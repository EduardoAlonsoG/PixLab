/**
 * Mediciones de tiempo de los filtros de color según el número de píxeles.
 * Cada filtro se ejecuta una vez de calentamiento (para que el compilador
 * JIT optimice el ciclo) y luego RUNS veces; se reporta la mediana.
 *
 * Uso: servir el proyecto por HTTP y abrir /tests/benchmark.html.
 */
import { ImageBuffer } from '../src/core/ImageBuffer.js';
import {
  brightness,
  contrast,
  grayscale,
  invert,
  posterize,
  saturation,
  sepia,
  threshold,
} from '../src/filters/color.js';
import { clampByte } from '../src/utils/clamp.js';
import { measure, median } from '../src/utils/perf.js';

/** Resoluciones de prueba de CLAUDE.md, sección 6. */
const SIZES = [
  [512, 512],
  [1920, 1080],
  [4000, 3000],
];

/** Ejecuciones medidas por filtro y resolución. */
const RUNS = 5;

const PIXELS_PER_MEGAPIXEL = 1e6;

/**
 * Brillo calculado directamente por canal, sin tabla de consulta. Solo
 * existe como referencia para medir la ganancia de la LUT de brightness().
 *
 * @param {ImageBuffer} buffer
 * @param {number} amount Desplazamiento b.
 * @returns {ImageBuffer}
 */
function brightnessWithoutLut(buffer, amount) {
  const output = new ImageBuffer(buffer.width, buffer.height);
  const source = buffer.data;
  const target = output.data;
  for (let i = 0; i < source.length; i += 4) {
    target[i] = clampByte(source[i] + amount);
    target[i + 1] = clampByte(source[i + 1] + amount);
    target[i + 2] = clampByte(source[i + 2] + amount);
    target[i + 3] = source[i + 3];
  }
  return output;
}

const FILTERS = [
  ['Grises BT.601', (buffer) => grayscale(buffer, { standard: 'bt601' })],
  ['Sepia', (buffer) => sepia(buffer)],
  ['Negativo', (buffer) => invert(buffer)],
  ['Brillo +40', (buffer) => brightness(buffer, { amount: 40 })],
  ['Brillo +40 sin LUT (referencia)', (buffer) => brightnessWithoutLut(buffer, 40)],
  ['Contraste +60', (buffer) => contrast(buffer, { amount: 60 })],
  ['Umbral 128', (buffer) => threshold(buffer, { level: 128 })],
  ['Posterización 4', (buffer) => posterize(buffer, { levels: 4 })],
  ['Saturación +50 %', (buffer) => saturation(buffer, { amount: 50 })],
];

/**
 * Crea un buffer opaco con ruido pseudoaleatorio reproducible
 * (generador congruencial lineal con semilla fija).
 *
 * @param {number} width
 * @param {number} height
 * @returns {ImageBuffer}
 */
function noiseBuffer(width, height) {
  const buffer = new ImageBuffer(width, height);
  let seed = 12345;
  for (let i = 0; i < buffer.data.length; i++) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    buffer.data[i] = (i & 3) === 3 ? 255 : seed >>> 24;
  }
  return buffer;
}

const header = ['Filtro', ...SIZES.map(([w, h]) => `${w}×${h}`), 'ms / MP (4000×3000)'];
const rows = [header, header.map(() => '---')];
const buffers = SIZES.map(([w, h]) => noiseBuffer(w, h));

for (const [name, run] of FILTERS) {
  const medians = buffers.map((buffer) => {
    run(buffer);
    const samples = Array.from({ length: RUNS }, () => measure(() => run(buffer)).ms);
    return median(samples);
  });
  const largest = buffers[buffers.length - 1];
  const megapixels = (largest.width * largest.height) / PIXELS_PER_MEGAPIXEL;
  rows.push([
    name,
    ...medians.map((ms) => ms.toFixed(1)),
    (medians[medians.length - 1] / megapixels).toFixed(2),
  ]);
}

const environment = `Navegador: ${navigator.userAgent}\nNúcleos lógicos: ${navigator.hardwareConcurrency}\n` +
  `Ejecuciones por celda: ${RUNS} (mediana, tras 1 de calentamiento). Tiempos en ms.\n\n`;
document.getElementById('results').textContent =
  environment + rows.map((cells) => `| ${cells.join(' | ')} |`).join('\n');
