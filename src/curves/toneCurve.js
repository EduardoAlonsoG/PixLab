/**
 * Curva de tono: remapeo de los niveles de la imagen con una curva
 * paramétrica definida por puntos de control, aplicada mediante tablas de
 * consulta (LUT).
 *
 * Hay una curva maestra, que actúa sobre los tres canales, y una curva por
 * canal (R, G y B). La curva es una función y = f(x) del nivel de entrada
 * x ∈ [0, 255]; sus extremos están fijos en (0, 0) y (255, 255).
 */
import { CHANNELS, ImageBuffer } from '../core/ImageBuffer.js';
import { CHANNEL_LEVELS, clampByte } from '../utils/clamp.js';
import { bezierPoint, catmullRomSlopes, evaluateCatmullRom } from './interpolation.js';

/** Métodos de construcción de la curva. */
export const CurveMethod = Object.freeze({
  /** Spline de Catmull-Rom: interpola, pasa por todos los puntos. */
  CATMULL_ROM: 'catmull-rom',
  /** Bézier con los puntos como polígono de control: aproxima. */
  BEZIER: 'bezier',
});

/** Curvas editables: la maestra y una por canal. */
export const CURVE_CHANNELS = Object.freeze(['master', 'red', 'green', 'blue']);

/** Curva identidad: la diagonal y = x. */
export const IDENTITY_CURVE = Object.freeze([Object.freeze([0, 0]), Object.freeze([255, 255])]);

/** Muestras del parámetro t para invertir x(t) en la curva de Bézier. */
const BEZIER_SAMPLES = 1024;

/**
 * Evalúa la curva en los 256 niveles de entrada, sin acotar el resultado
 * (Catmull-Rom puede sobrepasar [0, 255] entre puntos muy inclinados; el
 * editor dibuja ese sobrepaso y la tabla lo acota).
 *
 * Catmull-Rom se evalúa directamente en cada x. En Bézier, la curva está
 * parametrizada por t: se muestrea en BEZIER_SAMPLES valores de t y cada
 * nivel x se obtiene interpolando linealmente entre las dos muestras que
 * lo rodean. Como las x de control son crecientes, x(t) es creciente y la
 * curva es una función de x.
 *
 * @param {import('./interpolation.js').ControlPoint[]} points Puntos ordenados por x, de x = 0 a x = 255.
 * @param {string} method Uno de CurveMethod.
 * @returns {Float64Array} y para x = 0, 1, …, 255.
 */
export function sampleCurve(points, method) {
  const values = new Float64Array(CHANNEL_LEVELS);
  if (method === CurveMethod.CATMULL_ROM) {
    const slopes = catmullRomSlopes(points);
    for (let x = 0; x < CHANNEL_LEVELS; x++) {
      values[x] = evaluateCatmullRom(points, slopes, x);
    }
    return values;
  }

  let previous = bezierPoint(points, 0);
  let level = 0;
  for (let s = 1; s <= BEZIER_SAMPLES && level < CHANNEL_LEVELS; s++) {
    const current = bezierPoint(points, s / BEZIER_SAMPLES);
    while (level < CHANNEL_LEVELS && level <= current[0]) {
      const span = current[0] - previous[0];
      const t = span > 0 ? (level - previous[0]) / span : 0;
      values[level] = previous[1] + t * (current[1] - previous[1]);
      level++;
    }
    previous = current;
  }
  return values;
}

/**
 * Tabla de consulta de la curva: la curva se evalúa una vez por nivel y
 * después cada píxel se remapea con una sola indexación.
 *
 * Fórmula: LUT[i] = clamp(round(curva(i)), 0, 255),   i = 0 … 255
 *
 * @param {import('./interpolation.js').ControlPoint[]} points
 * @param {string} method Uno de CurveMethod.
 * @returns {Uint8ClampedArray}
 */
export function buildCurveLut(points, method) {
  const values = sampleCurve(points, method);
  const lut = new Uint8ClampedArray(CHANNEL_LEVELS);
  for (let i = 0; i < CHANNEL_LEVELS; i++) {
    lut[i] = clampByte(values[i]);
  }
  return lut;
}

/**
 * Indica si la curva es la identidad: todos sus puntos sobre y = x. Con
 * puntos colineales, tanto Catmull-Rom como Bézier dan la recta.
 *
 * @param {import('./interpolation.js').ControlPoint[]} points
 * @returns {boolean}
 */
export function isIdentityCurve(points) {
  return points.every(([x, y]) => x === y);
}

/**
 * Composición de dos tablas: aplicar `inner` y luego `outer` equivale a
 * aplicar una sola tabla.
 *
 * Fórmula: LUT[v] = outer[inner[v]]
 *
 * @param {Uint8ClampedArray} outer Tabla que se aplica en segundo lugar.
 * @param {Uint8ClampedArray} inner Tabla que se aplica primero.
 * @returns {Uint8ClampedArray}
 */
export function composeLuts(outer, inner) {
  const lut = new Uint8ClampedArray(CHANNEL_LEVELS);
  for (let v = 0; v < CHANNEL_LEVELS; v++) {
    lut[v] = outer[inner[v]];
  }
  return lut;
}

/**
 * Operación del pipeline: aplica la curva maestra y las curvas por canal.
 * Las cuatro curvas se reducen a tres tablas, una por canal, componiendo
 * la maestra con la de cada canal; cada píxel hace tres indexaciones.
 *
 * Fórmula: C' = LUT_c[C],   con LUT_c[v] = curva_c(curva_maestra(v)),  c ∈ {R, G, B}
 *
 * @param {ImageBuffer} buffer Imagen de entrada.
 * @param {{method: string, master: Array, red: Array, green: Array, blue: Array}} params
 * @returns {ImageBuffer}
 */
export function applyToneCurve(buffer, params) {
  const master = buildCurveLut(params.master, params.method);
  const [red, green, blue] = ['red', 'green', 'blue']
    .map((channel) => composeLuts(buildCurveLut(params[channel], params.method), master));

  const source = buffer.data;
  const output = new ImageBuffer(buffer.width, buffer.height, null, buffer.borderMode);
  const target = output.data;
  for (let i = 0; i < source.length; i += CHANNELS) {
    target[i] = red[source[i]];
    target[i + 1] = green[source[i + 1]];
    target[i + 2] = blue[source[i + 2]];
    target[i + 3] = source[i + 3];
  }
  return output;
}

