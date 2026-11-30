/**
 * Partícula: un punto material con estado cinemático, tiempo de vida y
 * apariencia. Su comportamiento lo deciden el sistema (integración y ciclo
 * de vida) y el preajuste (emisión, fuerzas y forma).
 *
 * Las posiciones, velocidades y tamaños están en píxeles de la imagen;
 * el tiempo, en segundos.
 */
export class Particle {
  constructor() {
    this.reset();
  }

  /**
   * Devuelve la partícula al estado inicial para reutilizarla. El sistema
   * recicla las partículas muertas en lugar de crear objetos nuevos en
   * cada cuadro (agrupación de objetos), lo que evita pausas del
   * recolector de basura durante la animación.
   */
  reset() {
    /** Posición (px). */
    this.x = 0;
    this.y = 0;
    /** Velocidad (px/s). */
    this.vx = 0;
    this.vy = 0;
    /** Aceleración constante (px/s²), por ejemplo la gravedad. */
    this.ax = 0;
    this.ay = 0;
    /** Vida restante y vida inicial (s). */
    this.life = 0;
    this.maxLife = 0;
    /** Radio (px). */
    this.size = 1;
    /** Color [R, G, B] en [0, 255]. */
    this.color = [255, 255, 255];
    /** Opacidad máxima, [0, 1]; la efectiva decae con la vida. */
    this.baseAlpha = 1;
    /** Opacidad efectiva en el cuadro actual, [0, 1]. */
    this.alpha = 0;
    /** Fase aleatoria para movimientos periódicos, en radianes. */
    this.phase = 0;
    /** Amplitud de la aceleración oscilatoria horizontal (px/s²). */
    this.swayAmplitude = 0;
  }

  /** @returns {boolean} true mientras le quede vida. */
  get alive() {
    return this.life > 0;
  }

  /**
   * Tiempo transcurrido desde que nació.
   *
   * Fórmula: edad = vidaMáxima − vida
   *
   * @returns {number} Segundos.
   */
  get age() {
    return this.maxLife - this.life;
  }
}
