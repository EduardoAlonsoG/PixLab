/**
 * Medición de tiempos de ejecución con el reloj de alta resolución
 * del navegador (performance.now, en milisegundos con fracción).
 */

/**
 * Ejecuta una función síncrona y mide cuánto tarda.
 *
 * Fórmula: t = performance.now() al terminar − performance.now() al iniciar
 *
 * @template T
 * @param {() => T} task Función a medir.
 * @returns {{ result: T, ms: number }} Resultado de la función y tiempo transcurrido.
 */
export function measure(task) {
  const start = performance.now();
  const result = task();
  return { result, ms: performance.now() - start };
}

/**
 * Mediana de una lista de tiempos. Se prefiere a la media porque no la
 * distorsionan las ejecuciones atípicas (recolección de basura, JIT).
 *
 * @param {number[]} samples Tiempos medidos en milisegundos.
 * @returns {number}
 */
export function median(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

/**
 * Formatea un tiempo en milisegundos con una precisión legible.
 *
 * @param {number} ms Tiempo en milisegundos.
 * @returns {string}
 */
export function formatMs(ms) {
  return ms < 10 ? `${ms.toFixed(2)} ms` : `${ms.toFixed(1)} ms`;
}
