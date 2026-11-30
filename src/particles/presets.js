/**
 * Preajustes del sistema de partículas: nieve, destellos y bokeh.
 *
 * Cada preajuste define:
 * - rate(bounds): partículas por segundo para la densidad 1.
 * - spawn(particle, bounds, random): estado inicial de una partícula.
 * - accelerate(particle, out): aceleración total del cuadro (px/s²).
 * - opacity(particle): opacidad efectiva según la vida.
 * - intensity(distance, radius): forma de la partícula, en [0, 1].
 * - rays: longitud relativa de los rayos en cruz (0 = sin rayos).
 * - blend: modo de composición (BlendMode).
 * - prewarmSeconds: segundos que se simulan al activarlo (precalentamiento).
 *
 * Las magnitudes se expresan como fracciones del lado menor S de la
 * imagen, y las tasas en función de su forma (ancho o área relativos a
 * S), para que el efecto, y su costo, sean iguales a cualquier resolución.
 */
import { BlendMode } from '../core/compositing.js';
import { clamp } from '../utils/clamp.js';

const TWO_PI = 2 * Math.PI;

/**
 * Cobertura de un píxel en el borde de un disco: 1 dentro, 0 fuera y una
 * rampa de un píxel en el contorno, que suaviza el borde (antialiasing).
 *
 * Fórmula: cobertura = clamp(r − d + ½, 0, 1)
 *
 * @param {number} distance Distancia del centro del píxel al centro del disco.
 * @param {number} radius Radio del disco.
 * @returns {number}
 */
export function discCoverage(distance, radius) {
  return clamp(radius - distance + 0.5, 0, 1);
}

/**
 * Opacidad que decae linealmente con la vida restante (CLAUDE.md, sección 4.5).
 *
 * Fórmula: α = α₀ · vida / vidaMáxima
 *
 * @param {import('./Particle.js').Particle} particle
 * @returns {number}
 */
export function linearFade(particle) {
  return particle.baseAlpha * (particle.life / particle.maxLife);
}

/**
 * Opacidad que aparece y desaparece suavemente: medio periodo de seno a lo
 * largo de la vida, para que las partículas grandes no surjan de golpe.
 *
 * Fórmula: α = α₀ · sin(π · edad / vidaMáxima)
 *
 * @param {import('./Particle.js').Particle} particle
 * @returns {number}
 */
export function pulseFade(particle) {
  return particle.baseAlpha * Math.sin((Math.PI * particle.age) / particle.maxLife);
}

/**
 * Lado menor de la imagen, unidad de las magnitudes de los preajustes.
 *
 * @param {{width: number, height: number}} bounds
 * @returns {number}
 */
function shortSide(bounds) {
  return Math.min(bounds.width, bounds.height);
}

/**
 * Ancho de la imagen en unidades de su lado menor: 1 si es cuadrada, 1.78
 * si es 16:9 horizontal. Depende de la forma de la imagen, no de su
 * resolución.
 *
 * @param {{width: number, height: number}} bounds
 * @returns {number}
 */
function relativeWidth(bounds) {
  return bounds.width / shortSide(bounds);
}

/**
 * Área de la imagen en unidades del lado menor al cuadrado.
 *
 * Fórmula: área relativa = (ancho · alto) / S²
 *
 * Como los tamaños de las partículas son proporcionales a S, emitir en
 * proporción al área relativa (y no a los megapíxeles) da el mismo
 * número de partículas, y el mismo aspecto, a cualquier resolución.
 *
 * @param {{width: number, height: number}} bounds
 * @returns {number}
 */
function relativeArea(bounds) {
  return (bounds.width * bounds.height) / shortSide(bounds) ** 2;
}

/** Valor aleatorio uniforme en [min, max). */
const between = (random, min, max) => min + (max - min) * random();

/** Paleta cálida y pastel del bokeh. */
const BOKEH_COLORS = Object.freeze([
  Object.freeze([255, 190, 120]),
  Object.freeze([255, 150, 170]),
  Object.freeze([170, 200, 255]),
  Object.freeze([255, 230, 160]),
]);

export const PRESETS = Object.freeze({
  /**
   * Nieve: copos blancos opacos que nacen en el borde superior y caen con
   * gravedad baja, oscilando horizontalmente con una aceleración senoidal.
   * El último 10 % de su vida se desvanecen; normalmente salen antes por abajo.
   */
  snow: Object.freeze({
    label: 'Nieve',
    blend: BlendMode.OVER,
    prewarmSeconds: 8,
    rays: 0,
    /** 30 copos por segundo por cada lado menor de ancho del borde superior. */
    rate: (bounds) => 30 * relativeWidth(bounds),
    spawn(particle, bounds, random) {
      const s = shortSide(bounds);
      particle.size = s * between(random, 0.002, 0.006);
      particle.x = random() * bounds.width;
      particle.y = -2 * particle.size;
      // Los copos grandes caen más rápido: sensación de profundidad
      const fall = s * (0.04 + 12 * particle.size / s);
      particle.vx = s * between(random, -0.01, 0.01);
      particle.vy = fall;
      particle.ax = 0;
      particle.ay = s * 0.004;
      particle.maxLife = (2 * bounds.height) / fall;
      particle.life = particle.maxLife;
      particle.color = [255, 255, 255];
      particle.baseAlpha = between(random, 0.75, 0.95);
      particle.phase = random() * TWO_PI;
      particle.swayAmplitude = s * 0.02;
    },
    /** Oscilación senoidal: ax = A·sin(ω·edad + φ), con ω = 1.5 rad/s. */
    accelerate(particle, out) {
      out.x = particle.ax + particle.swayAmplitude * Math.sin(1.5 * particle.age + particle.phase);
      out.y = particle.ay;
    },
    opacity: (particle) => particle.baseAlpha * Math.min(1, particle.life / (0.1 * particle.maxLife)),
    intensity: discCoverage,
  }),

  /**
   * Destellos: chispas cálidas de vida corta en toda el área, con brillo
   * radial y rayos en cruz, compuestas por suma de luz.
   */
  sparkles: Object.freeze({
    label: 'Destellos',
    blend: BlendMode.ADDITIVE,
    prewarmSeconds: 1,
    rays: 2.5,
    /** 25 destellos por segundo por cada S² de área. */
    rate: (bounds) => 25 * relativeArea(bounds),
    spawn(particle, bounds, random) {
      const s = shortSide(bounds);
      particle.size = s * between(random, 0.004, 0.016);
      particle.x = random() * bounds.width;
      particle.y = random() * bounds.height;
      const angle = random() * TWO_PI;
      const speed = s * between(random, 0, 0.02);
      particle.vx = speed * Math.cos(angle);
      particle.vy = speed * Math.sin(angle);
      particle.ax = 0;
      particle.ay = 0;
      particle.maxLife = between(random, 0.3, 1);
      particle.life = particle.maxLife;
      particle.color = [255, between(random, 200, 240), between(random, 120, 180)];
      particle.baseAlpha = 1;
      particle.phase = 0;
    },
    accelerate(particle, out) {
      out.x = particle.ax;
      out.y = particle.ay;
    },
    opacity: linearFade,
    /** Brillo que cae con el cuadrado de la distancia: f = (1 − d/r)² */
    intensity: (distance, radius) => {
      const falloff = 1 - distance / radius;
      return falloff > 0 ? falloff * falloff : 0;
    },
  }),

  /**
   * Bokeh: discos grandes, tenues y de colores, que derivan lentamente
   * hacia arriba. Su intensidad crece hacia el borde, como el desenfoque
   * de las luces puntuales en fotografía.
   */
  bokeh: Object.freeze({
    label: 'Bokeh',
    blend: BlendMode.ADDITIVE,
    prewarmSeconds: 8,
    rays: 0,
    /** 2 discos por segundo por cada S² de área. */
    rate: (bounds) => 2 * relativeArea(bounds),
    spawn(particle, bounds, random) {
      const s = shortSide(bounds);
      particle.size = s * between(random, 0.03, 0.08);
      particle.x = random() * bounds.width;
      particle.y = random() * bounds.height;
      particle.vx = s * between(random, -0.01, 0.01);
      particle.vy = s * between(random, -0.015, 0.005);
      particle.ax = 0;
      particle.ay = -s * 0.002;
      particle.maxLife = between(random, 4, 8);
      particle.life = particle.maxLife;
      particle.color = BOKEH_COLORS[Math.floor(random() * BOKEH_COLORS.length)];
      particle.baseAlpha = between(random, 0.18, 0.35);
      particle.phase = 0;
    },
    accelerate(particle, out) {
      out.x = particle.ax;
      out.y = particle.ay;
    },
    opacity: pulseFade,
    /** Disco con borde más brillante: f = (0.6 + 0.4·(d/r)⁴) · cobertura */
    intensity: (distance, radius) => {
      const t = distance / radius;
      return (0.6 + 0.4 * t * t * t * t) * discCoverage(distance, radius);
    },
  }),
});
