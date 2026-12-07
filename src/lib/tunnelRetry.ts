/** Пауза перед очередной попыткой поднять туннель: 5, 10, 20 … секунд, не больше 5 минут. */
export function retryDelaySec(failures: number): number {
  const n = Math.max(1, Math.floor(failures));
  return Math.min(300, 5 * 2 ** Math.min(n - 1, 10));
}
