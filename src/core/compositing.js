/**
 * Composición digital de capas (Porter y Duff, 1984).
 *
 * Cada píxel tiene un color C y una cobertura α ∈ [0, 1]. Componer es
 * decidir el color resultante cuando una fuente S se coloca sobre un
 * destino D. Los buffers guardan el color sin premultiplicar, como
 * ImageData; las fórmulas convierten a premultiplicado (C·α) cuando hace
 * falta.
 */
import { CHANNELS, ImageBuffer } from './ImageBuffer.js';
import { CHANNEL_MAX, clampByte } from '../utils/clamp.js';

/** Modos de composición de una capa sobre otra. */
export const BlendMode = Object.freeze({
  /** S sobre D: la fuente tapa al destino según su cobertura. */
  OVER: 'over',
  /** S más D: las luces se suman y nunca oscurecen ("lighter"). */
  ADDITIVE: 'additive',
});

/**
 * Operador "over" de Porter-Duff sobre un píxel del destino, que se
 * modifica en sitio. Con colores sin premultiplicar:
 *
 *   αo = αs + αd·(1 − αs)
 *   Co = (Cs·αs + Cd·αd·(1 − αs)) / αo        (Co = 0 si αo = 0)
 *
 * @param {Uint8ClampedArray} target Arreglo RGBA del destino.
 * @param {number} index Índice del canal R del píxel.
 * @param {number} red Color de la fuente, [0, 255].
 * @param {number} green
 * @param {number} blue
 * @param {number} alpha Cobertura de la fuente, [0, 1].
 */
export function blendOver(target, index, red, green, blue, alpha) {
  if (alpha <= 0) {
    return;
  }
  const destinationAlpha = target[index + 3] / CHANNEL_MAX;
  const remaining = destinationAlpha * (1 - alpha);
  const outAlpha = alpha + remaining;
  target[index] = clampByte((red * alpha + target[index] * remaining) / outAlpha);
  target[index + 1] = clampByte((green * alpha + target[index + 1] * remaining) / outAlpha);
  target[index + 2] = clampByte((blue * alpha + target[index + 2] * remaining) / outAlpha);
  target[index + 3] = clampByte(outAlpha * CHANNEL_MAX);
}

/**
 * Composición aditiva sobre un píxel del destino, que se modifica en
 * sitio. El destino acumula luz premultiplicada y se marca opaco: así,
 * al sumarlo después a la imagen (plus-lighter o flatten), un píxel
 * negro no aporta nada y uno iluminado suma su color.
 *
 *   Co = min(255, Cd + Cs·αs),   αo = 1
 *
 * @param {Uint8ClampedArray} target Arreglo RGBA del destino.
 * @param {number} index Índice del canal R del píxel.
 * @param {number} red Color de la fuente, [0, 255].
 * @param {number} green
 * @param {number} blue
 * @param {number} alpha Intensidad de la fuente, [0, 1].
 */
export function blendAdditive(target, index, red, green, blue, alpha) {
  if (alpha <= 0) {
    return;
  }
  target[index] = clampByte(target[index] + red * alpha);
  target[index + 1] = clampByte(target[index + 1] + green * alpha);
  target[index + 2] = clampByte(target[index + 2] + blue * alpha);
  target[index + 3] = CHANNEL_MAX;
}

/** Función de composición para cada BlendMode. */
export const BLENDERS = Object.freeze({
  [BlendMode.OVER]: blendOver,
  [BlendMode.ADDITIVE]: blendAdditive,
});

/**
 * Aplana dos capas del mismo tamaño en una imagen nueva: compone la capa
 * superior sobre la base con el modo indicado. Es la composición de la
 * exportación; en pantalla, el navegador aplica las mismas fórmulas.
 *
 * @param {ImageBuffer} base Capa inferior (la imagen procesada).
 * @param {ImageBuffer} layer Capa superior (las partículas).
 * @param {string} mode Uno de BlendMode.
 * @returns {ImageBuffer}
 */
export function flattenLayers(base, layer, mode) {
  if (base.width !== layer.width || base.height !== layer.height) {
    throw new RangeError('Las capas deben tener el mismo tamaño para aplanarse.');
  }
  const blend = BLENDERS[mode];
  const output = base.clone();
  const { data } = layer;
  for (let i = 0; i < data.length; i += CHANNELS) {
    const alpha = data[i + 3] / CHANNEL_MAX;
    blend(output.data, i, data[i], data[i + 1], data[i + 2], alpha);
  }
  return output;
}

/**
 * Compone la imagen sobre un fondo opaco de color uniforme: elimina la
 * transparencia, como requieren los formatos sin canal alfa (JPG).
 *
 * Fórmula ("over" con destino opaco): C = Cs·αs + Cfondo·(1 − αs),  α = 1
 *
 * @param {ImageBuffer} buffer Imagen posiblemente transparente.
 * @param {[number, number, number]} background Color del fondo.
 * @returns {ImageBuffer}
 */
export function flattenOnto(buffer, background) {
  const output = new ImageBuffer(buffer.width, buffer.height, null, buffer.borderMode);
  const [red, green, blue] = background;
  const { data } = buffer;
  const target = output.data;
  for (let i = 0; i < target.length; i += CHANNELS) {
    target[i] = red;
    target[i + 1] = green;
    target[i + 2] = blue;
    target[i + 3] = CHANNEL_MAX;
    blendOver(target, i, data[i], data[i + 1], data[i + 2], data[i + 3] / CHANNEL_MAX);
  }
  return output;
}
