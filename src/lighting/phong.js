/**
 * Modelo de iluminación local de Phong con una luz puntual, aplicado sobre
 * el mapa de normales de la imagen.
 *
 * La intensidad en cada punto es la suma de tres términos:
 * - ambiental: luz indirecta uniforme, independiente de la geometría;
 * - difuso (Lambert): proporcional al coseno entre la normal y la luz;
 * - especular: brillo concentrado alrededor de la dirección de reflexión,
 *   cuya concentración controla el exponente n.
 *
 * Observador ortográfico: V = (0, 0, 1) en todos los píxeles.
 */
import { CHANNELS, ImageBuffer } from '../core/ImageBuffer.js';
import { CHANNEL_MAX, clampByte } from '../utils/clamp.js';
import { computeNormals, normalsToImage } from './normalMap.js';

/** Variantes del término especular y modo de depuración. */
export const ShadingModel = Object.freeze({
  /** Phong (1975): vector reflejado R y (R·V)ⁿ. */
  PHONG: 'phong',
  /** Blinn-Phong (1977): vector medio H y (N·H)ⁿ. */
  BLINN_PHONG: 'blinn-phong',
  /** Muestra el mapa de normales codificado como color. */
  NORMALS: 'normals',
});

/**
 * Parámetros por omisión. La posición de la luz es relativa a la imagen
 * (0 a 1) y su altura está en unidades del lado menor, para que el efecto
 * no dependa de la resolución.
 */
export const DEFAULT_LIGHTING = Object.freeze({
  lightX: 0.3,
  lightY: 0.3,
  lightZ: 0.5,
  ambient: 0.35,
  diffuse: 0.8,
  specular: 0.4,
  shininess: 24,
  strength: 4,
  model: ShadingModel.BLINN_PHONG,
});

/**
 * Términos difuso y especular para una normal unitaria N y el vector sin
 * normalizar hacia la luz (lx, ly, lz), con V = (0, 0, 1).
 *
 * Fórmulas:
 *   L = normalizar(lx, ly, lz)
 *   difuso = max(0, N·L)                                  (Lambert)
 *   Phong:        R = 2(N·L)N − L,   especular = max(0, R·V)ⁿ = max(0, R_z)ⁿ
 *   Blinn-Phong:  H = normalizar(L + V),   especular = max(0, N·H)ⁿ
 *
 * Si la luz está detrás de la superficie (N·L ≤ 0) no hay brillo especular.
 *
 * @param {number} nx Normal unitaria.
 * @param {number} ny
 * @param {number} nz
 * @param {number} lx Vector del punto a la luz, sin normalizar.
 * @param {number} ly
 * @param {number} lz
 * @param {number} shininess Exponente de brillo n.
 * @param {string} model ShadingModel.PHONG o ShadingModel.BLINN_PHONG.
 * @param {{diffuse: number, specular: number}} out Objeto donde se escriben los términos.
 */
export function lightingTerms(nx, ny, nz, lx, ly, lz, shininess, model, out) {
  const inverseLength = 1 / Math.sqrt(lx * lx + ly * ly + lz * lz);
  const ux = lx * inverseLength;
  const uy = ly * inverseLength;
  const uz = lz * inverseLength;
  const lambert = nx * ux + ny * uy + nz * uz;
  out.diffuse = Math.max(0, lambert);
  if (lambert <= 0) {
    out.specular = 0;
    return;
  }
  let cosine;
  if (model === ShadingModel.PHONG) {
    // Componente z del reflejo R = 2(N·L)N − L, que es R·V con V = (0, 0, 1)
    cosine = 2 * lambert * nz - uz;
  } else {
    // H = normalizar(L + V)
    const hz = uz + 1;
    const inverseHalf = 1 / Math.sqrt(ux * ux + uy * uy + hz * hz);
    cosine = (nx * ux + ny * uy + nz * hz) * inverseHalf;
  }
  out.specular = cosine > 0 ? cosine ** shininess : 0;
}

/**
 * Operación del pipeline: ilumina la imagen como una superficie en relieve.
 *
 * Fórmula de color (luz blanca, Ia = Id = Is = 1):
 *   C' = C · (ka + kd · difuso) + 255 · ks · especular
 *
 * El término ambiental y el difuso modulan el color propio del píxel; el
 * especular suma un brillo blanco, como el de un material plástico.
 *
 * En la vista previa reducida (contexto con escala 1/f) cada píxel abarca
 * f píxeles originales, así que la pendiente por píxel es f veces mayor;
 * la fuerza se multiplica por la escala para compensarlo.
 *
 * @param {ImageBuffer} buffer Imagen de entrada.
 * @param {typeof DEFAULT_LIGHTING} params Parámetros del modelo y de la luz.
 * @param {{scale?: number}} [context] Escala respecto a la imagen original.
 * @returns {ImageBuffer}
 */
export function shade(buffer, params, { scale = 1 } = {}) {
  const normals = computeNormals(buffer, params.strength * scale);
  if (params.model === ShadingModel.NORMALS) {
    return normalsToImage(normals, buffer);
  }

  const { width, height } = buffer;
  const source = buffer.data;
  const output = new ImageBuffer(width, height, null, buffer.borderMode);
  const target = output.data;
  const { nx, ny, nz } = normals;
  const lightX = params.lightX * width;
  const lightY = params.lightY * height;
  const lightZ = params.lightZ * Math.min(width, height);
  const highlight = CHANNEL_MAX * params.specular;
  const terms = { diffuse: 0, specular: 0 };

  for (let y = 0, p = 0; y < height; y++) {
    for (let x = 0; x < width; x++, p++) {
      // Vector del centro del píxel a la luz
      lightingTerms(nx[p], ny[p], nz[p], lightX - (x + 0.5), lightY - (y + 0.5), lightZ,
        params.shininess, params.model, terms);
      const factor = params.ambient + params.diffuse * terms.diffuse;
      const shine = highlight * terms.specular;
      const i = p * CHANNELS;
      target[i] = clampByte(source[i] * factor + shine);
      target[i + 1] = clampByte(source[i + 1] * factor + shine);
      target[i + 2] = clampByte(source[i + 2] * factor + shine);
      target[i + 3] = source[i + 3];
    }
  }
  return output;
}
