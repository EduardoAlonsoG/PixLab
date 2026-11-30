/**
 * Histograma RGB en tiempo real del resultado del pipeline.
 *
 * El histograma de un canal c es la función de frecuencias
 *
 *   h_c(k) = #{ píxeles con C = k },   k = 0 … 255
 *
 * Muestra cuantitativamente el efecto de las operaciones de tono: el brillo
 * desplaza la distribución, el contraste la estira o comprime alrededor de
 * 128, la posterización la reduce a n barras y la umbralización a dos.
 *
 * Solo cuentan los píxeles con alfa > 0: las esquinas transparentes que
 * deja una rotación no son parte de la imagen y no deben inflar h(0).
 */
import { blendAdditive } from '../core/compositing.js';
import { CHANNELS } from '../core/ImageBuffer.js';
import { LUMA_BT601, luminance } from '../filters/color.js';
import { CHANNEL_LEVELS, CHANNEL_MAX } from '../utils/clamp.js';
import { RasterSurface } from './rasterSurface.js';

/**
 * @typedef {object} Histogram
 * @property {Uint32Array} red Frecuencia de cada nivel del canal R.
 * @property {Uint32Array} green
 * @property {Uint32Array} blue
 * @property {number} count Píxeles contados (alfa > 0).
 * @property {number} lumaMean Media de la luma BT.601, μ = ΣY / N.
 * @property {number} lumaDeviation Desviación estándar, σ = √(ΣY²/N − μ²).
 * @property {number} shadowClipped Fracción de píxeles con algún canal en 0.
 * @property {number} highlightClipped Fracción de píxeles con algún canal en 255.
 */

/**
 * Calcula el histograma de cada canal en un solo recorrido del arreglo
 * RGBA, junto con la media y la desviación estándar de la luma
 *
 *   Y = 0.299·R + 0.587·G + 0.114·B,   μ = ΣY / N,   σ² = ΣY² / N − μ²
 *
 * y la fracción de píxeles saturados: con algún canal en 0 (sombras
 * recortadas) o en 255 (luces recortadas). Un recorte indica información
 * perdida que ninguna operación posterior puede recuperar.
 *
 * @param {import('../core/ImageBuffer.js').ImageBuffer} buffer Imagen.
 * @returns {Histogram}
 */
export function computeHistogram(buffer) {
  const red = new Uint32Array(CHANNEL_LEVELS);
  const green = new Uint32Array(CHANNEL_LEVELS);
  const blue = new Uint32Array(CHANNEL_LEVELS);
  const { data } = buffer;
  let count = 0;
  let lumaSum = 0;
  let lumaSquares = 0;
  let shadows = 0;
  let highlights = 0;
  for (let i = 0; i < data.length; i += CHANNELS) {
    if (data[i + 3] === 0) {
      continue;
    }
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    red[r]++;
    green[g]++;
    blue[b]++;
    const y = luminance(r, g, b, LUMA_BT601);
    lumaSum += y;
    lumaSquares += y * y;
    if (r === 0 || g === 0 || b === 0) {
      shadows++;
    }
    if (r === CHANNEL_MAX || g === CHANNEL_MAX || b === CHANNEL_MAX) {
      highlights++;
    }
    count++;
  }
  const lumaMean = count > 0 ? lumaSum / count : 0;
  // max(0, …) absorbe el error de redondeo cuando la varianza es casi nula
  const lumaDeviation = count > 0 ? Math.sqrt(Math.max(0, lumaSquares / count - lumaMean * lumaMean)) : 0;
  return {
    red,
    green,
    blue,
    count,
    lumaMean,
    lumaDeviation,
    shadowClipped: count > 0 ? shadows / count : 0,
    highlightClipped: count > 0 ? highlights / count : 0,
  };
}

/** Color de las barras de cada canal y su intensidad en la suma aditiva. */
const BAR_COLORS = Object.freeze([
  Object.freeze([CHANNEL_MAX, 0, 0]),
  Object.freeze([0, CHANNEL_MAX, 0]),
  Object.freeze([0, 0, CHANNEL_MAX]),
]);
const BAR_INTENSITY = 0.8;

/** Guías verticales en los cuartos del rango de niveles. */
const GUIDE = Object.freeze([60, 66, 78, 255]);
const GUIDE_DIVISIONS = 4;

/** Decimales de las estadísticas y factor de porcentaje. */
const STAT_DECIMALS = 1;
const PERCENT = 100;

export class HistogramView {
  /**
   * @param {HTMLCanvasElement} canvas Lienzo de las barras.
   * @param {HTMLElement} statsElement Elemento donde se escriben las estadísticas.
   */
  constructor(canvas, statsElement) {
    this.surface = new RasterSurface(canvas);
    this.statsElement = statsElement;
  }

  /**
   * Dibuja el histograma con primitivas propias. Cada columna de píxeles
   * representa uno o varios niveles (se toma la frecuencia máxima entre
   * ellos). La altura usa escala de raíz cuadrada respecto a la frecuencia
   * máxima de los tres canales,
   *
   *   altura = √(f / f_max) · alto
   *
   * Con escala lineal, un área de color plano o los píxeles saturados en
   * 0 o 255 forman picos que aplastan el resto de la distribución. La raíz
   * comprime los picos y, al ser monótona, conserva el orden de las barras.
   *
   * Las barras de los tres canales se componen con la fórmula aditiva
   * Co = min(255, Cd + Cs·αs): donde coinciden R y G se ve amarillo, R y B
   * magenta, G y B cian, y los tres juntos se ven grises claros. Es la
   * síntesis aditiva del modelo RGB aplicada a la propia gráfica.
   *
   * @param {Histogram} histogram
   */
  draw(histogram) {
    const { surface } = this;
    surface.begin();
    const { width, height, data } = surface.raster;
    const channels = [histogram.red, histogram.green, histogram.blue];
    let peak = 0;
    for (const bins of channels) {
      for (const value of bins) {
        peak = Math.max(peak, value);
      }
    }
    if (peak > 0) {
      for (let x = 0; x < width; x++) {
        const firstBin = Math.floor((x * CHANNEL_LEVELS) / width);
        const lastBin = Math.max(firstBin, Math.floor(((x + 1) * CHANNEL_LEVELS) / width) - 1);
        channels.forEach((bins, channel) => {
          let value = 0;
          for (let bin = firstBin; bin <= lastBin; bin++) {
            value = Math.max(value, bins[bin]);
          }
          const barHeight = Math.round(Math.sqrt(value / peak) * height);
          const [r, g, b] = BAR_COLORS[channel];
          for (let y = height - barHeight; y < height; y++) {
            blendAdditive(data, (y * width + x) * CHANNELS, r, g, b, BAR_INTENSITY);
          }
        });
      }
    }
    // Guías solo donde no hay barras: un segmento de Bresenham cuyo color
    // es nulo en los píxeles ya ocupados
    for (let k = 1; k < GUIDE_DIVISIONS; k++) {
      const x = Math.round((k * (width - 1)) / GUIDE_DIVISIONS);
      surface.line(x, 0, x, height - 1, (y) => (data[(y * width + x) * CHANNELS + 3] === 0 ? GUIDE : null));
    }
    surface.commit();
    this.showStats(histogram);
  }

  /**
   * Escribe la media y la desviación de la luma y los porcentajes de
   * píxeles saturados.
   *
   * @param {Histogram} histogram
   */
  showStats({ count, lumaMean, lumaDeviation, shadowClipped, highlightClipped }) {
    if (count === 0) {
      this.statsElement.textContent = 'Sin píxeles visibles.';
      return;
    }
    const percent = (fraction) => `${(fraction * PERCENT).toFixed(STAT_DECIMALS)} %`;
    this.statsElement.textContent =
      `Luma: μ ${lumaMean.toFixed(STAT_DECIMALS)} · σ ${lumaDeviation.toFixed(STAT_DECIMALS)}\n` +
      `Saturados: ${percent(shadowClipped)} en 0 · ${percent(highlightClipped)} en 255`;
  }
}
