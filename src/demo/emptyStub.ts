export const GlobalWorkerOptions: { workerSrc: string } = { workerSrc: "" };
export class TextLayer {
  constructor(_options?: Record<string, unknown>) {}
  render(): Promise<void> { return Promise.resolve(); }
  cancel(): void {}
}
export function getDocument(_src?: unknown): { promise: Promise<never> } {
  return { promise: Promise.reject(new Error("Disabled in demo")) };
}
export class Hls {
  static isSupported(): boolean { return false; }
  on(_event?: string, _handler?: (...args: unknown[]) => void): void {}
  loadSource(_src?: string): void {}
  attachMedia(_media?: HTMLMediaElement | null): void {}
  destroy(): void {}
}
export default Hls;
