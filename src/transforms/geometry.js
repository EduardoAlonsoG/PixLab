/**
 * Transformaciones geométricas por mapeo inverso.
 *
 * Mapeo directo (descartado): recorrer cada píxel de origen, transformarlo
 * con M y escribir en el destino. Como las posiciones transformadas se
 * redondean, varios píxeles de origen caen en el mismo destino y otros
 * destinos no reciben ninguno: quedan huecos.
 *
 * Mapeo inverso (implementado): recorrer cada píxel de destino, llevarlo
 * al origen con M⁻¹ y muestrear ahí. Todo píxel de destino recibe
 * exactamente un valor, así que no puede haber huecos.
 *
 * Convención de centros: el píxel (i, j) ocupa el cuadrado
 * [i, i+1) × [j, j+1) del plano y su centro está en (i + 0.5, j + 0.5).
 * Las matrices actúan sobre ese plano continuo.
 */
import { ImageBuffer } from '../core/ImageBuffer.js';
import { applyToPoint, compose, degreesToRadians, invert, multiply, rotate, scale, shear, translate } from './matrix.js';
import { Interpolation, SAMPLERS } from './sampling.js';

/** Máximo de píxeles del resultado (6000 × 6000): protege la memoria. */
export const MAX_OUTPUT_PIXELS = 36_000_000;

/** Tolerancia para que el error de redondeo no agregue una fila o columna. */
const BOUNDS_EPSILON = 1e-6;

/** Desplazamiento entre el índice de un píxel y su centro en el plano. */
const PIXEL_CENTER = 0.5;

const FULL_TURN_DEGREES = 360;

/**
 * Parámetros de la transformación que no cambian la imagen.
 * Escalas como factor (1 = 100 %), rotación en grados, sesgado adimensional.
 */
export const IDENTITY_TRANSFORM = Object.freeze({
  rotation: 0,
  scaleX: 1,
  scaleY: 1,
  shearX: 0,
  shearY: 0,
  flipX: false,
  flipY: false,
  interpolation: Interpolation.BILINEAR,
});

/**
 * Indica si los parámetros describen la transformación identidad
 * (la interpolación no cuenta: sin transformación no se interpola).
 *
 * @param {typeof IDENTITY_TRANSFORM} params
 * @returns {boolean}
 */
export function isIdentityTransform(params) {
  return (
    params.rotation % FULL_TURN_DEGREES === 0 &&
    params.scaleX === 1 &&
    params.scaleY === 1 &&
    params.shearX === 0 &&
    params.shearY === 0 &&
    !params.flipX &&
    !params.flipY
  );
}

/**
 * Compone la matriz de la transformación alrededor del centro de la
 * imagen. Se lee de derecha a izquierda: llevar el centro al origen,
 * escalar (con signo negativo si hay reflexión), sesgar, rotar y devolver
 * el centro a su lugar.
 *
 * Fórmula: M = T(cx, cy) · R(θ) · Sh(shx, shy) · S(sx·fx, sy·fy) · T(−cx, −cy)
 *          con fx, fy = −1 si hay reflexión en ese eje, 1 si no.
 *
 * @param {number} width Ancho de la imagen de origen.
 * @param {number} height Alto de la imagen de origen.
 * @param {typeof IDENTITY_TRANSFORM} params Parámetros de la transformación.
 * @returns {number[]} Matriz 3x3.
 */
export function buildTransformMatrix(width, height, params) {
  const cx = width / 2;
  const cy = height / 2;
  const flipX = params.flipX ? -1 : 1;
  const flipY = params.flipY ? -1 : 1;
  return compose(
    translate(cx, cy),
    rotate(degreesToRadians(params.rotation)),
    shear(params.shearX, params.shearY),
    scale(params.scaleX * flipX, params.scaleY * flipY),
    translate(-cx, -cy),
  );
}

/**
 * Rectángulo contenedor alineado a los ejes de la imagen transformada:
 * se transforman las cuatro esquinas y se toman sus extremos. En una
 * transformación afín las rectas siguen siendo rectas, así que la imagen
 * transformada es un paralelogramo contenido en ese rectángulo.
 *
 * @param {number[]} matrix Matriz de la transformación.
 * @param {number} width Ancho de origen.
 * @param {number} height Alto de origen.
 * @returns {{minX: number, minY: number, width: number, height: number}}
 *   Origen del rectángulo en el plano y dimensiones enteras del destino.
 */
export function boundingBox(matrix, width, height) {
  const corners = [[0, 0], [width, 0], [0, height], [width, height]]
    .map(([x, y]) => applyToPoint(matrix, x, y));
  const xs = corners.map((corner) => corner.x);
  const ys = corners.map((corner) => corner.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  return {
    minX,
    minY,
    width: Math.max(1, Math.ceil(Math.max(...xs) - minX - BOUNDS_EPSILON)),
    height: Math.max(1, Math.ceil(Math.max(...ys) - minY - BOUNDS_EPSILON)),
  };
}

/**
 * Aplica una transformación afín arbitraria por mapeo inverso.
 *
 * Algoritmo:
 *   1. Rectángulo contenedor de las cuatro esquinas transformadas.
 *   2. M' = T(−minX, −minY) · M, para que el resultado empiece en (0, 0).
 *   3. Para cada píxel de destino, con centro (xd + 0.5, yd + 0.5):
 *        (xs, ys) = M'⁻¹ · (xd + 0.5, yd + 0.5, 1)
 *   4. Si (xs, ys) cae dentro de la imagen de origen, se muestrea en
 *      (xs − 0.5, ys − 0.5) con el método elegido; si no, queda transparente.
 *
 * @param {ImageBuffer} buffer Imagen de origen.
 * @param {number[]} matrix Matriz afín 3x3.
 * @param {string} [interpolation] Uno de Interpolation.
 * @returns {ImageBuffer} Imagen transformada, con fondo transparente.
 * @throws {RangeError} Si el resultado excede MAX_OUTPUT_PIXELS.
 */
export function applyAffine(buffer, matrix, interpolation = Interpolation.BILINEAR) {
  const sample = SAMPLERS[interpolation];
  if (!sample) {
    throw new RangeError(`Método de interpolación desconocido: ${interpolation}`);
  }
  const box = boundingBox(matrix, buffer.width, buffer.height);
  if (box.width * box.height > MAX_OUTPUT_PIXELS) {
    throw new RangeError(
      `El resultado mediría ${box.width} × ${box.height} px, más de lo que se puede procesar. Reduce la escala.`,
    );
  }

  const placed = multiply(translate(-box.minX, -box.minY), matrix);
  // Coeficientes de la inversa: la última fila de una matriz afín es [0 0 1]
  const [a, b, c, d, e, f] = invert(placed);

  const output = new ImageBuffer(box.width, box.height, null, buffer.borderMode);
  const target = output.data;
  const { width: sourceWidth, height: sourceHeight } = buffer;

  for (let yd = 0; yd < box.height; yd++) {
    const cy = yd + PIXEL_CENTER;
    for (let xd = 0; xd < box.width; xd++) {
      const cx = xd + PIXEL_CENTER;
      const xs = a * cx + b * cy + c;
      const ys = d * cx + e * cy + f;
      if (xs >= 0 && ys >= 0 && xs < sourceWidth && ys < sourceHeight) {
        sample(buffer, xs - PIXEL_CENTER, ys - PIXEL_CENTER, target, (yd * box.width + xd) * 4);
      }
    }
  }
  return output;
}

/**
 * Operación del pipeline: rotación, reflexión, escalado y sesgado
 * compuestos en una sola matriz y aplicados con una sola interpolación.
 *
 * @param {ImageBuffer} buffer Imagen de entrada.
 * @param {typeof IDENTITY_TRANSFORM} params Parámetros de la transformación.
 * @returns {ImageBuffer}
 */
export function transformBuffer(buffer, params) {
  const matrix = buildTransformMatrix(buffer.width, buffer.height, params);
  return applyAffine(buffer, matrix, params.interpolation);
}
