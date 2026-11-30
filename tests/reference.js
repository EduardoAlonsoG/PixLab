/**
 * Implementaciones de referencia que la aplicación NO usa. Existen solo
 * para comparar contra ellas en las mediciones y en las figuras del
 * documento, y así justificar con datos las decisiones de diseño.
 */
import { ImageBuffer } from '../src/core/ImageBuffer.js';
import { catmullRomSlopes, evaluateCatmullRom } from '../src/curves/interpolation.js';
import { clampByte } from '../src/utils/clamp.js';
import { boundingBox } from '../src/transforms/geometry.js';
import { applyToPoint, invert, multiply, translate } from '../src/transforms/matrix.js';

const PIXEL_CENTER = 0.5;

/**
 * Transformación por MAPEO DIRECTO: recorre los píxeles de origen, los
 * transforma con M y escribe en el píxel de destino donde caen. Es la
 * técnica que el proyecto descarta, porque deja huecos.
 *
 * @param {ImageBuffer} buffer Imagen de origen.
 * @param {number[]} matrix Matriz afín 3x3.
 * @returns {{ result: ImageBuffer, holes: number, covered: number }}
 *   Imagen resultante, píxeles sin escribir dentro de la región
 *   transformada y total de píxeles de esa región.
 */
export function forwardMapping(buffer, matrix) {
  const box = boundingBox(matrix, buffer.width, buffer.height);
  const placed = multiply(translate(-box.minX, -box.minY), matrix);
  const result = new ImageBuffer(box.width, box.height);
  const written = new Uint8Array(box.width * box.height);

  for (let y = 0; y < buffer.height; y++) {
    for (let x = 0; x < buffer.width; x++) {
      const point = applyToPoint(placed, x + PIXEL_CENTER, y + PIXEL_CENTER);
      const xd = Math.floor(point.x);
      const yd = Math.floor(point.y);
      if (xd >= 0 && yd >= 0 && xd < box.width && yd < box.height) {
        const source = (y * buffer.width + x) * 4;
        const target = (yd * box.width + xd) * 4;
        result.data.set(buffer.data.subarray(source, source + 4), target);
        written[yd * box.width + xd] = 1;
      }
    }
  }

  // Un hueco es un píxel de destino cuyo centro cae dentro de la imagen
  // transformada (su preimagen está en el origen) pero que nadie escribió
  const inverse = invert(placed);
  let holes = 0;
  let covered = 0;
  for (let yd = 0; yd < box.height; yd++) {
    for (let xd = 0; xd < box.width; xd++) {
      const back = applyToPoint(inverse, xd + PIXEL_CENTER, yd + PIXEL_CENTER);
      if (back.x >= 0 && back.y >= 0 && back.x < buffer.width && back.y < buffer.height) {
        covered++;
        holes += written[yd * box.width + xd] === 0 ? 1 : 0;
      }
    }
  }
  return { result, holes, covered };
}

/**
 * Circunferencia PARAMÉTRICA ingenua: evalúa (cx + r·cos t, cy + r·sin t)
 * en `steps` ángulos equiespaciados y redondea. Con pocos pasos para el
 * radio deja huecos; con muchos repite píxeles. Es la alternativa que el
 * algoritmo del punto medio evita, sin trigonometría ni redondeos.
 *
 * @param {number} cx
 * @param {number} cy
 * @param {number} radius
 * @param {number} steps Número de ángulos evaluados.
 * @param {(x: number, y: number) => void} plot
 */
export function parametricCircle(cx, cy, radius, steps, plot) {
  for (let i = 0; i < steps; i++) {
    const t = (2 * Math.PI * i) / steps;
    plot(Math.round(cx + radius * Math.cos(t)), Math.round(cy + radius * Math.sin(t)));
  }
}

/**
 * Curva de tono SIN tabla de consulta: evalúa la spline de Catmull-Rom
 * para cada canal de cada píxel. Es la alternativa que la tabla de 256
 * entradas evita; existe solo para medir la diferencia.
 *
 * @param {ImageBuffer} buffer
 * @param {Array<[number, number]>} points Puntos de control de la curva (la misma para los tres canales).
 * @returns {ImageBuffer}
 */
export function toneCurveWithoutLut(buffer, points) {
  const slopes = catmullRomSlopes(points);
  const output = new ImageBuffer(buffer.width, buffer.height);
  const { data } = buffer;
  for (let i = 0; i < data.length; i += 4) {
    output.data[i] = clampByte(evaluateCatmullRom(points, slopes, data[i]));
    output.data[i + 1] = clampByte(evaluateCatmullRom(points, slopes, data[i + 1]));
    output.data[i + 2] = clampByte(evaluateCatmullRom(points, slopes, data[i + 2]));
    output.data[i + 3] = data[i + 3];
  }
  return output;
}

/**
 * Estima el exponente de Hurst de un campo de alturas con su variograma.
 * En un movimiento browniano fraccionario, la diferencia cuadrática media
 * entre puntos a distancia d crece como d^(2H):
 *
 *   γ(d) = E[(h(x + d) − h(x))²] ∝ d^(2H)   ⇒   log γ = 2H · log d + c
 *
 * Se calcula γ para distancias horizontales y verticales d = 1, 2, 4, …,
 * y H se obtiene de la pendiente de la recta de mínimos cuadrados.
 *
 * @param {Float32Array} field Campo de lado `size`.
 * @param {number} size
 * @param {number[]} lags Distancias a evaluar.
 * @returns {number} H estimado.
 */
export function estimateHurst(field, size, lags) {
  const points = lags.map((d) => {
    let sum = 0;
    let count = 0;
    for (let y = 0; y < size - d; y++) {
      for (let x = 0; x < size - d; x++) {
        const h = field[y * size + x];
        sum += (field[y * size + x + d] - h) ** 2 + (field[(y + d) * size + x] - h) ** 2;
        count += 2;
      }
    }
    return [Math.log(d), Math.log(sum / count)];
  });
  const n = points.length;
  const meanX = points.reduce((s, [x]) => s + x, 0) / n;
  const meanY = points.reduce((s, [, y]) => s + y, 0) / n;
  const slope = points.reduce((s, [x, y]) => s + (x - meanX) * (y - meanY), 0) /
    points.reduce((s, [x]) => s + (x - meanX) ** 2, 0);
  return slope / 2;
}

/**
 * Energía de alta frecuencia: promedio de la diferencia absoluta de luma
 * entre píxeles vecinos horizontales en una ventana central. Una imagen
 * más borrosa tiene bordes más suaves y, por lo tanto, menor energía.
 *
 * Fórmula: E = (1/N) · Σ |Y(x+1, y) − Y(x, y)|
 *
 * @param {ImageBuffer} buffer
 * @param {number} size Lado de la ventana central.
 * @returns {number}
 */
export function highFrequencyEnergy(buffer, size) {
  const x0 = Math.floor((buffer.width - size) / 2);
  const y0 = Math.floor((buffer.height - size) / 2);
  const luma = (x, y) => {
    const i = (y * buffer.width + x) * 4;
    return 0.299 * buffer.data[i] + 0.587 * buffer.data[i + 1] + 0.114 * buffer.data[i + 2];
  };
  let total = 0;
  for (let y = y0; y < y0 + size; y++) {
    for (let x = x0; x < x0 + size - 1; x++) {
      total += Math.abs(luma(x + 1, y) - luma(x, y));
    }
  }
  return total / (size * (size - 1));
}
