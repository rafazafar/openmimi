export type HttpTransport = (url: string, init: RequestInit) => Promise<Response>;
export type Fields = Record<string, unknown>;
export interface McpTransport {
  request(message: Fields, signal?: AbortSignal): Promise<unknown>;
  notify(message: Fields, signal?: AbortSignal): Promise<void>;
  close(): Promise<void>;
}

/** Subscribe resolves once notifications are enabled. The host must bound its queue and surface disconnects. */
export interface GattTransport {
  read(service: string, characteristic: string): Promise<Uint8Array>;
  write(service: string, characteristic: string, bytes: Uint8Array): Promise<void>;
  subscribe(
    service: string,
    characteristic: string,
    signal?: AbortSignal,
  ): Promise<AsyncIterable<Uint8Array>>;
  unsubscribe(service: string, characteristic: string): Promise<void>;
}
export interface WifiApTransport {
  connect(host: string, port: number, signal?: AbortSignal): Promise<void>;
  read(signal?: AbortSignal): AsyncIterable<Uint8Array>;
  close(): Promise<void>;
}
export interface UsbTransport {
  vendorId: number;
  productId: number;
  claim(index: number): Promise<void>;
  transferOut(endpoint: number, bytes: Uint8Array, signal: AbortSignal): Promise<void>;
  transferIn(endpoint: number, signal: AbortSignal): Promise<Uint8Array>;
  release(index: number): Promise<void>;
}
export interface FileSystemTransport {
  list(): Promise<string[]>;
  open(name: string): Promise<Blob>;
}
export interface OpusDecoderPort {
  decode(packet: Uint8Array, samples: number): Promise<Int16Array>;
  reset(): void;
  close(): void;
}
