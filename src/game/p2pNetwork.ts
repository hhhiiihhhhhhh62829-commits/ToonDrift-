import Peer, { DataConnection } from 'peerjs';
import { GarageConfig, P2PRole, P2PSubMode, RemoteCarPacket } from './types';

export type P2PConnectionStatus =
  | 'idle'
  | 'creating'
  | 'waiting'
  | 'joining'
  | 'connected'
  | 'disconnected'
  | 'error';

export type P2PWireMessage =
  | { type: 'hello'; config: GarageConfig; subMode?: P2PSubMode }
  | { type: 'config'; config: GarageConfig }
  | { type: 'subMode'; subMode: P2PSubMode }
  | { type: 'rematch' }
  | { type: 'state'; packet: RemoteCarPacket }
  | { type: 'ping'; ts: number }
  | { type: 'pong'; ts: number };

export interface P2PCallbacks {
  onStatusChange: (status: P2PConnectionStatus, message?: string) => void;
  onRoomCreated: (roomCode: string) => void;
  onRemoteConfig: (config: GarageConfig) => void;
  onSubModeChange: (subMode: P2PSubMode) => void;
  onRemoteState: (packet: RemoteCarPacket) => void;
  onRematch: () => void;
  onPingUpdate: (pingMs: number) => void;
}

const ROOM_PREFIX = 'touge-legends-';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateRoomCode(): string {
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return code;
}

export function sanitizeRoomCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
}

export class TougeP2PClient {
  private peer: Peer | null = null;
  private conn: DataConnection | null = null;
  private pingTimer: number | null = null;
  private joinTimeoutTimer: number | null = null;
  private callbacks: P2PCallbacks;
  private role: P2PRole = 'host';
  private roomCode = '';
  private localConfig: GarageConfig;
  private currentSubMode: P2PSubMode = 'battle';
  private destroyed = false;

  constructor(callbacks: P2PCallbacks, initialConfig: GarageConfig) {
    this.callbacks = callbacks;
    this.localConfig = initialConfig;
  }

  public getRole(): P2PRole {
    return this.role;
  }

  public getRoomCode(): string {
    return this.roomCode;
  }

  public isConnected(): boolean {
    return Boolean(this.conn && this.conn.open);
  }

  public createRoom(localConfig: GarageConfig, subMode: P2PSubMode, attempt = 0) {
    this.cleanupConnectionOnly();
    this.destroyed = false;
    this.role = 'host';
    this.localConfig = localConfig;
    this.currentSubMode = subMode;
    this.callbacks.onStatusChange('creating', 'Creating drift room...');

    const code = generateRoomCode();
    this.roomCode = code;
    const peerId = `${ROOM_PREFIX}${code}`;

    const peer = new Peer(peerId, {
      debug: 0,
    });
    this.peer = peer;

    peer.on('open', () => {
      if (this.destroyed) return;
      this.callbacks.onRoomCreated(code);
      this.callbacks.onStatusChange('waiting', `Room ${code} ready — waiting for friend`);
    });

    peer.on('connection', (incoming) => {
      if (this.destroyed) {
        incoming.close();
        return;
      }
      // Accept first challenger; close stale connection if rejoining
      if (this.conn && this.conn.open) {
        this.conn.close();
      }
      this.attachConnection(incoming);
    });

    peer.on('error', (err) => {
      if (this.destroyed) return;
      if (err.type === 'unavailable-id' && attempt < 4) {
        this.createRoom(localConfig, subMode, attempt + 1);
        return;
      }
      this.callbacks.onStatusChange('error', err.message || 'P2P host error');
    });

    peer.on('disconnected', () => {
      if (this.destroyed) return;
      // Attempt signaling reconnect while preserving WebRTC data channel if open
      if (!this.conn || !this.conn.open) {
        this.callbacks.onStatusChange('disconnected', 'Signaling disconnected');
      }
    });
  }

  public joinRoom(rawCode: string, localConfig: GarageConfig) {
    const cleanCode = sanitizeRoomCode(rawCode);
    if (cleanCode.length !== 4) {
      this.callbacks.onStatusChange('error', 'Enter a valid 4-character Room Code.');
      return;
    }

    this.cleanupConnectionOnly();
    this.destroyed = false;
    this.role = 'guest';
    this.roomCode = cleanCode;
    this.localConfig = localConfig;
    this.callbacks.onStatusChange('joining', `Connecting to room ${cleanCode}...`);

    const peer = new Peer({
      debug: 0,
    });
    this.peer = peer;

    this.joinTimeoutTimer = window.setTimeout(() => {
      if (!this.conn || !this.conn.open) {
        this.callbacks.onStatusChange(
          'error',
          `Timed out joining ${cleanCode}. Check code or host connection.`
        );
      }
    }, 14000);

    peer.on('open', () => {
      if (this.destroyed) return;
      const targetId = `${ROOM_PREFIX}${cleanCode}`;
      const conn = peer.connect(targetId, {
        reliable: false, // fast UDP-like WebRTC data channel for 60fps telemetry
        serialization: 'json',
      });
      this.attachConnection(conn);
    });

    peer.on('error', (err) => {
      if (this.destroyed) return;
      if (this.joinTimeoutTimer !== null) {
        clearTimeout(this.joinTimeoutTimer);
        this.joinTimeoutTimer = null;
      }
      if (err.type === 'peer-unavailable') {
        this.callbacks.onStatusChange(
          'error',
          `Room ${cleanCode} not found. Verify the code with host.`
        );
      } else {
        this.callbacks.onStatusChange('error', err.message || 'Unable to connect to room.');
      }
    });
  }

  private attachConnection(conn: DataConnection) {
    this.conn = conn;

    conn.on('open', () => {
      if (this.destroyed) return;
      if (this.joinTimeoutTimer !== null) {
        clearTimeout(this.joinTimeoutTimer);
        this.joinTimeoutTimer = null;
      }
      this.callbacks.onStatusChange('connected', 'Connected via WebRTC P2P');
      // Immediately share car look (and mode if host)
      this.send({
        type: 'hello',
        config: this.localConfig,
        subMode: this.role === 'host' ? this.currentSubMode : undefined,
      });
      this.startPingLoop();
    });

    conn.on('data', (raw) => {
      if (this.destroyed || !raw || typeof raw !== 'object') return;
      const msg = raw as P2PWireMessage;
      switch (msg.type) {
        case 'hello':
          this.callbacks.onRemoteConfig(msg.config);
          if (msg.subMode && this.role === 'guest') {
            this.currentSubMode = msg.subMode;
            this.callbacks.onSubModeChange(msg.subMode);
          }
          break;
        case 'config':
          this.callbacks.onRemoteConfig(msg.config);
          break;
        case 'subMode':
          this.currentSubMode = msg.subMode;
          this.callbacks.onSubModeChange(msg.subMode);
          break;
        case 'rematch':
          this.callbacks.onRematch();
          break;
        case 'state':
          this.callbacks.onRemoteState(msg.packet);
          break;
        case 'ping':
          this.send({ type: 'pong', ts: msg.ts });
          break;
        case 'pong': {
          const rtt = Math.max(1, Math.round(performance.now() - msg.ts));
          this.callbacks.onPingUpdate(rtt);
          break;
        }
      }
    });

    conn.on('close', () => {
      if (this.destroyed) return;
      this.stopPingLoop();
      this.callbacks.onStatusChange('disconnected', 'Friend disconnected');
    });

    conn.on('error', () => {
      if (this.destroyed) return;
      this.callbacks.onStatusChange('error', 'P2P connection interrupted');
    });
  }

  private startPingLoop() {
    this.stopPingLoop();
    this.pingTimer = window.setInterval(() => {
      if (this.conn && this.conn.open) {
        this.send({ type: 'ping', ts: performance.now() });
      }
    }, 1000);
  }

  private stopPingLoop() {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  public sendConfig(config: GarageConfig) {
    this.localConfig = config;
    this.send({ type: 'config', config });
  }

  public sendSubMode(subMode: P2PSubMode) {
    this.currentSubMode = subMode;
    this.send({ type: 'subMode', subMode });
  }

  public sendRematch() {
    this.send({ type: 'rematch' });
  }

  public sendCarState(packet: RemoteCarPacket) {
    this.send({ type: 'state', packet });
  }

  private send(msg: P2PWireMessage) {
    if (this.conn && this.conn.open) {
      try {
        this.conn.send(msg);
      } catch {
        // Ignore transient send hiccup during tear-down
      }
    }
  }

  private cleanupConnectionOnly() {
    this.stopPingLoop();
    if (this.joinTimeoutTimer !== null) {
      clearTimeout(this.joinTimeoutTimer);
      this.joinTimeoutTimer = null;
    }
    if (this.conn) {
      try {
        this.conn.close();
      } catch {
        // ignore
      }
      this.conn = null;
    }
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // ignore
      }
      this.peer = null;
    }
  }

  public dispose() {
    this.destroyed = true;
    this.cleanupConnectionOnly();
  }
}
