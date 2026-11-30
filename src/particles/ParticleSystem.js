/**
 * Sistema de partículas (Reeves, 1983): un conjunto de partículas que
 * nacen de un emisor, se mueven bajo fuerzas, envejecen y mueren. Cada
 * cuadro ejecuta tres fases: emisión, actualización (integración numérica
 * y ciclo de vida) y dibujo.
 *
 * La simulación ocurre en coordenadas de la imagen; el dibujo puede
 * hacerse a cualquier escala, lo que permite animar sobre una capa de
 * menor resolución y exportar a resolución completa con el mismo estado.
 */
import { BLENDERS } from '../core/compositing.js';
import { midpointDisc } from '../primitives/circle.js';
import { bresenhamLine } from '../primitives/line.js';
import { Particle } from './Particle.js';
import { PRESETS } from './presets.js';

/** Límite de partículas vivas, para proteger el rendimiento. */
export const DEFAULT_MAX_PARTICLES = 4000;

/** Una partícula muere si se aleja más de este múltiplo de su radio fuera de la imagen. */
const OUTSIDE_MARGIN_RADII = 2;

/** Intensidad máxima de los rayos en cruz respecto al centro del destello. */
const RAY_INTENSITY = 0.8;

/** Radio mínimo de dibujo, para que las partículas pequeñas no desaparezcan al reducir la escala. */
const MIN_RADIUS = 0.5;

/** Paso fijo del precalentamiento: 30 pasos por segundo simulado. */
const PREWARM_STEP_SECONDS = 1 / 30;

export class ParticleSystem {
  /**
   * @param {object} [options]
   * @param {number} [options.maxParticles] Límite de partículas vivas.
   * @param {() => number} [options.random] Generador uniforme en [0, 1); inyectable para pruebas.
   */
  constructor({ maxParticles = DEFAULT_MAX_PARTICLES, random = Math.random } = {}) {
    this.maxParticles = maxParticles;
    this.random = random;
    /** @type {Particle[]} Partículas vivas. */
    this.particles = [];
    /** @type {Particle[]} Partículas muertas disponibles para reutilizarse. */
    this.pool = [];
    this.preset = null;
    this.bounds = { width: 1, height: 1 };
    /** Multiplicador de la tasa de emisión del preajuste. */
    this.density = 1;
    /** Fracción de partícula pendiente de emitir del cuadro anterior. */
    this.emissionCarry = 0;
    /** Vector reutilizable para la aceleración de cada partícula. */
    this.acceleration = { x: 0, y: 0 };
    /** Medias anchuras de cada fila de un disco, por radio (punto medio). */
    this.discCache = new Map();
  }

  /**
   * Selecciona un preajuste y vacía el sistema.
   *
   * @param {string|null} presetKey Clave de PRESETS, o null para ninguno.
   */
  configure(presetKey) {
    this.preset = presetKey ? PRESETS[presetKey] : null;
    this.clear();
  }

  /**
   * Fija el área de la imagen en la que viven las partículas.
   *
   * @param {number} width
   * @param {number} height
   */
  setBounds(width, height) {
    this.bounds = { width, height };
  }

  /** Mata todas las partículas y las devuelve al depósito. */
  clear() {
    this.pool.push(...this.particles);
    this.particles = [];
    this.emissionCarry = 0;
  }

  /** @returns {number} Partículas vivas. */
  get count() {
    return this.particles.length;
  }

  /** @returns {string|null} Modo de composición del preajuste activo. */
  get blendMode() {
    return this.preset?.blend ?? null;
  }

  /**
   * Emisión: crea las partículas que corresponden a dt segundos. La parte
   * fraccionaria se acumula para el siguiente cuadro, de modo que la tasa
   * media es exacta aunque cada cuadro emita un número entero.
   *
   * Fórmulas: esperadas = tasa · densidad · dt + acarreo
   *           emitidas = min(⌊esperadas⌋, máximo − vivas)
   *           acarreo = esperadas − ⌊esperadas⌋
   *
   * @param {number} dt Segundos transcurridos.
   * @returns {number} Partículas emitidas.
   */
  emit(dt) {
    if (!this.preset) {
      return 0;
    }
    const expected = this.preset.rate(this.bounds) * this.density * dt + this.emissionCarry;
    const whole = Math.floor(expected);
    this.emissionCarry = expected - whole;
    const count = Math.min(whole, this.maxParticles - this.particles.length);
    for (let i = 0; i < count; i++) {
      const particle = this.pool.pop() ?? new Particle();
      particle.reset();
      this.preset.spawn(particle, this.bounds, this.random);
      particle.alpha = this.preset.opacity(particle);
      this.particles.push(particle);
    }
    return Math.max(0, count);
  }

  /**
   * Actualización: integra el movimiento con el método de Euler
   * semi-implícito y aplica el ciclo de vida.
   *
   * Fórmulas (en este orden):
   *   v = v + a·dt
   *   p = p + v·dt        (usa la velocidad ya actualizada)
   *   vida = vida − dt
   *   α = opacidad(vida)
   *
   * Las partículas sin vida o demasiado lejos de la imagen se retiran
   * intercambiándolas con la última del arreglo (O(1)) y vuelven al depósito.
   *
   * @param {number} dt Segundos transcurridos.
   */
  update(dt) {
    if (!this.preset) {
      return;
    }
    const { width, height } = this.bounds;
    const acceleration = this.acceleration;
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const particle = this.particles[i];
      this.preset.accelerate(particle, acceleration);
      particle.vx += acceleration.x * dt;
      particle.vy += acceleration.y * dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.life -= dt;

      const margin = OUTSIDE_MARGIN_RADII * particle.size;
      const outside = particle.x < -margin || particle.y < -margin ||
        particle.x > width + margin || particle.y > height + margin;
      if (!particle.alive || outside) {
        this.pool.push(particle);
        this.particles[i] = this.particles[this.particles.length - 1];
        this.particles.pop();
      } else {
        particle.alpha = this.preset.opacity(particle);
      }
    }
  }

  /**
   * Avanza la simulación un cuadro: emisión y luego actualización.
   *
   * @param {number} dt Segundos transcurridos.
   */
  step(dt) {
    this.emit(dt);
    this.update(dt);
  }

  /**
   * Precalentamiento: simula sin dibujar los segundos que indique el
   * preajuste, con pasos fijos, para que el efecto aparezca ya en su
   * estado estacionario (la nieve cubriendo la imagen, el bokeh poblado)
   * en lugar de irse llenando desde cero.
   *
   * @param {number} [stepSeconds] Paso fijo de la simulación.
   */
  prewarm(stepSeconds = PREWARM_STEP_SECONDS) {
    const steps = Math.ceil((this.preset?.prewarmSeconds ?? 0) / stepSeconds);
    for (let i = 0; i < steps; i++) {
      this.step(stepSeconds);
    }
  }

  /**
   * Medias anchuras de cada fila de un disco de radio entero, obtenidas con
   * el algoritmo del punto medio y sin filas repetidas: el relleno por
   * tramos del punto medio visita algunas filas dos veces, lo que con
   * composición aditiva duplicaría su brillo.
   *
   * @param {number} radius Radio entero.
   * @returns {Int32Array} Media anchura de la fila dy en la posición dy + radio.
   */
  discRows(radius) {
    let rows = this.discCache.get(radius);
    if (!rows) {
      rows = new Int32Array(2 * radius + 1);
      midpointDisc(0, 0, radius, (xStart, xEnd, y) => {
        rows[y + radius] = Math.max(rows[y + radius], xEnd);
      });
      this.discCache.set(radius, rows);
    }
    return rows;
  }

  /**
   * Dibuja las partículas vivas sobre un buffer, componiendo cada píxel con
   * el modo del preajuste. Para cada partícula:
   *   1. Se recorren las filas del disco que la contiene (punto medio).
   *   2. En cada píxel se evalúa la forma f(d, r), con d medida desde el
   *      centro del píxel, y se compone el color con cobertura α·f.
   *   3. Si el preajuste tiene rayos, se trazan dos segmentos en cruz con
   *      Bresenham, con intensidad (1 − t)² según la distancia al centro.
   *
   * @param {import('../core/ImageBuffer.js').ImageBuffer} target Capa destino.
   * @param {number} [scale=1] Píxeles del destino por píxel de imagen.
   */
  render(target, scale = 1) {
    if (!this.preset) {
      return;
    }
    const blend = BLENDERS[this.preset.blend];
    const { intensity, rays } = this.preset;
    const { width, height, data } = target;

    const plot = (x, y, red, green, blue, alpha) => {
      if (x >= 0 && y >= 0 && x < width && y < height) {
        blend(data, (y * width + x) * 4, red, green, blue, alpha);
      }
    };

    for (const particle of this.particles) {
      if (particle.alpha <= 0) {
        continue;
      }
      const [red, green, blue] = particle.color;
      const cx = particle.x * scale;
      const cy = particle.y * scale;
      const radius = Math.max(MIN_RADIUS, particle.size * scale);
      const extent = Math.ceil(radius + 1);
      const rows = this.discRows(extent);
      const column = Math.floor(cx);
      const row = Math.floor(cy);

      for (let dy = -extent; dy <= extent; dy++) {
        const y = row + dy;
        const half = rows[dy + extent];
        for (let x = column - half; x <= column + half; x++) {
          const distance = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
          const strength = intensity(distance, radius);
          if (strength > 0) {
            plot(x, y, red, green, blue, particle.alpha * strength);
          }
        }
      }

      const length = Math.round(radius * rays);
      if (length > 0) {
        const rayAlpha = particle.alpha * RAY_INTENSITY;
        const rayPlot = (x, y, step) => {
          const t = Math.abs(step - length) / length;
          if (t > 0) {
            plot(x, y, red, green, blue, rayAlpha * (1 - t) * (1 - t));
          }
        };
        bresenhamLine(column - length, row, column + length, row, rayPlot);
        bresenhamLine(column, row - length, column, row + length, rayPlot);
      }
    }
  }
}
