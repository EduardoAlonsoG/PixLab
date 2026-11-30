/**
 * Dibujo de la imagen y presentación en pantalla.
 *
 * Mantiene las dos capas del escenario (ver CLAUDE.md, sección 3.4):
 * - capa de imagen: recibe el mapa de bits resultante con putImageData;
 * - capa de partículas: encima de la anterior, con su propio bucle de
 *   animación; su resolución es la de la imagen, limitada a
 *   PARTICLE_MAX_SIDE por lado para mantener la fluidez.
 *
 * Ambas ocupan la misma caja en pantalla. El tamaño en pantalla lo decide el CSS a partir de las variables
 * --image-width, --image-ratio y --zoom del escenario: en modo "ajustar"
 * la imagen cabe en el área visible; con zoom fijo mide W·zoom píxeles y
 * el área visible se desplaza.
 */

import { BlendMode, flattenLayers } from './compositing.js';
import { ImageBuffer } from './ImageBuffer.js';

/** Niveles de zoom disponibles, como factor de escala de presentación. */
export const ZOOM_LEVELS = Object.freeze([0.25, 0.5, 1, 2, 4, 8, 16]);

/** Tolerancia relativa para no considerar "siguiente" el nivel en el que ya se está. */
const ZOOM_TOLERANCE = 0.001;

/** Lado máximo de la capa de partículas, en píxeles. */
export const PARTICLE_MAX_SIDE = 1600;

/** Paso de tiempo máximo: tras una pausa larga (pestaña oculta) la simulación no da un salto. */
const MAX_FRAME_SECONDS = 0.1;

/** Cada cuánto se reportan las estadísticas de la animación, en segundos. */
const STATS_INTERVAL_SECONDS = 0.5;

const MS_PER_SECOND = 1000;

/** Mezcla CSS de la capa de partículas con la imagen, por modo de composición. */
const CSS_BLEND = Object.freeze({
  [BlendMode.OVER]: 'normal',
  [BlendMode.ADDITIVE]: 'plus-lighter',
});

export class Renderer {
  /**
   * @param {object} layers
   * @param {HTMLElement} layers.viewport Área visible con desplazamiento.
   * @param {HTMLElement} layers.stage Contenedor de las capas.
   * @param {HTMLCanvasElement} layers.imageCanvas Capa de imagen.
   * @param {HTMLCanvasElement} layers.particleCanvas Capa de partículas.
   */
  constructor({ viewport, stage, imageCanvas, particleCanvas }) {
    this.viewport = viewport;
    this.stage = stage;
    this.imageCanvas = imageCanvas;
    this.particleCanvas = particleCanvas;
    this.imageContext = imageCanvas.getContext('2d');
    this.particleContext = particleCanvas.getContext('2d');
    /** @type {ImageBuffer|null} Mapa de bits de la capa de partículas. */
    this.particleRaster = null;
    /** Píxeles de la capa de partículas por píxel de imagen (≤ 1). */
    this.particleScale = 1;
    /** Identificador del cuadro de animación pendiente, o null si el bucle está detenido. */
    this.animationFrame = null;
    /** Factor de zoom fijo, o null en modo "ajustar". */
    this.zoom = null;
    /** Ancho lógico de la imagen mostrada: el de resolución completa. */
    this.logicalWidth = imageCanvas.width;
  }

  /**
   * Vuelca un buffer en la capa de imagen con putImageData, que copia los
   * píxeles tal cual, sin escalado ni interpolación por parte del navegador.
   *
   * En la previsualización reducida el buffer es más pequeño que la imagen
   * real; `logicalSize` indica el tamaño real para que la presentación en
   * pantalla no cambie: el navegador amplía la vista previa al mismo
   * tamaño mostrado.
   *
   * @param {import('./ImageBuffer.js').ImageBuffer} buffer Imagen a mostrar.
   * @param {{width: number, height: number}} [logicalSize] Tamaño a resolución completa.
   */
  drawImage(buffer, logicalSize = buffer) {
    this.resizeLayers(buffer, logicalSize);
    this.imageContext.putImageData(buffer.toImageData(), 0, 0);
  }

  /**
   * Ajusta la resolución interna de las capas y publica en CSS las
   * dimensiones lógicas de la imagen para su escalado de presentación.
   * La capa de imagen toma la resolución del buffer; la de partículas,
   * la resolución lógica escalada para no exceder PARTICLE_MAX_SIDE.
   * Cambiar width/height de un canvas borra su contenido, por eso solo se
   * reasignan cuando cambian realmente.
   *
   * @param {{width: number, height: number}} pixels Resolución del buffer a pintar.
   * @param {{width: number, height: number}} logical Resolución completa de la imagen.
   */
  resizeLayers(pixels, logical) {
    this.particleScale = Math.min(1, PARTICLE_MAX_SIDE / Math.max(logical.width, logical.height));
    const particles = {
      width: Math.max(1, Math.round(logical.width * this.particleScale)),
      height: Math.max(1, Math.round(logical.height * this.particleScale)),
    };
    for (const [canvas, size] of [[this.imageCanvas, pixels], [this.particleCanvas, particles]]) {
      if (canvas.width !== size.width || canvas.height !== size.height) {
        canvas.width = size.width;
        canvas.height = size.height;
      }
    }
    if (!this.particleRaster || this.particleRaster.width !== particles.width ||
        this.particleRaster.height !== particles.height) {
      this.particleRaster = new ImageBuffer(particles.width, particles.height);
    }
    this.logicalWidth = logical.width;
    this.stage.style.setProperty('--image-width', `${logical.width}px`);
    this.stage.style.setProperty('--image-ratio', String(logical.width / logical.height));
  }

  /**
   * Escala de presentación efectiva: píxeles de pantalla (CSS) por píxel
   * de imagen. En modo "ajustar" se mide del tamaño real del escenario.
   *
   * @returns {number}
   */
  get displayScale() {
    return this.zoom ?? this.stage.getBoundingClientRect().width / this.logicalWidth;
  }

  /**
   * Cambia el zoom conservando en el centro del área visible el mismo
   * punto de la imagen que estaba ahí antes del cambio.
   *
   * Fórmula: fracción = (scroll + visible/2) / tamaño;
   *          scroll' = fracción · tamaño' − visible/2
   *
   * @param {number|null} zoom Factor de zoom, o null para ajustar al área visible.
   */
  setZoom(zoom) {
    const { viewport } = this;
    const centerX = (viewport.scrollLeft + viewport.clientWidth / 2) / viewport.scrollWidth;
    const centerY = (viewport.scrollTop + viewport.clientHeight / 2) / viewport.scrollHeight;

    this.zoom = zoom;
    this.stage.classList.toggle('is-zoomed', zoom !== null);
    this.stage.style.setProperty('--zoom', String(zoom ?? 1));

    viewport.scrollLeft = centerX * viewport.scrollWidth - viewport.clientWidth / 2;
    viewport.scrollTop = centerY * viewport.scrollHeight - viewport.clientHeight / 2;
  }

  /**
   * Siguiente nivel de ZOOM_LEVELS en la dirección indicada a partir de
   * la escala actual (que en modo "ajustar" puede no ser un nivel exacto).
   *
   * @param {1|-1} direction 1 para acercar, −1 para alejar.
   * @returns {number}
   */
  nextZoomLevel(direction) {
    const current = this.displayScale;
    if (direction > 0) {
      return ZOOM_LEVELS.find((level) => level > current * (1 + ZOOM_TOLERANCE)) ?? ZOOM_LEVELS[ZOOM_LEVELS.length - 1];
    }
    return [...ZOOM_LEVELS].reverse().find((level) => level < current * (1 - ZOOM_TOLERANCE)) ?? ZOOM_LEVELS[0];
  }

  /**
   * Inicia el bucle de animación de partículas con requestAnimationFrame.
   * Cada cuadro mide el tiempo real transcurrido (delta de tiempo), avanza
   * la simulación ese tiempo, dibuja las partículas sobre el mapa de bits
   * de la capa y lo vuelca con putImageData. Usar el tiempo real, y no un
   * paso fijo por cuadro, hace que la velocidad de las partículas no
   * dependa de la frecuencia de refresco del monitor.
   *
   * @param {import('../particles/ParticleSystem.js').ParticleSystem} system Sistema a animar.
   * @param {(stats: {fps: number, frameMs: number, count: number}) => void} [onStats]
   *   Recibe cada medio segundo los cuadros por segundo, el costo medio de
   *   simular y dibujar un cuadro, y las partículas vivas.
   */
  startParticleLoop(system, onStats) {
    this.stopParticleLoop();
    this.particleCanvas.style.mixBlendMode = CSS_BLEND[system.blendMode];
    let last = performance.now();
    let frames = 0;
    let workMs = 0;
    let elapsed = 0;

    const frame = (now) => {
      const dt = Math.min((now - last) / MS_PER_SECOND, MAX_FRAME_SECONDS);
      last = now;
      const start = performance.now();
      system.step(dt);
      this.particleRaster.data.fill(0);
      system.render(this.particleRaster, this.particleScale);
      this.particleContext.putImageData(this.particleRaster.toImageData(), 0, 0);
      workMs += performance.now() - start;

      frames++;
      elapsed += dt;
      if (elapsed >= STATS_INTERVAL_SECONDS) {
        onStats?.({ fps: frames / elapsed, frameMs: workMs / frames, count: system.count });
        frames = 0;
        workMs = 0;
        elapsed = 0;
      }
      this.animationFrame = requestAnimationFrame(frame);
    };
    this.animationFrame = requestAnimationFrame(frame);
  }

  /** Detiene la animación y borra la capa de partículas. */
  stopParticleLoop() {
    if (this.animationFrame !== null) {
      cancelAnimationFrame(this.animationFrame);
      this.animationFrame = null;
    }
    this.particleContext.clearRect(0, 0, this.particleCanvas.width, this.particleCanvas.height);
    this.particleCanvas.style.mixBlendMode = '';
  }

  /**
   * Aplana la imagen y las partículas en una sola imagen para exportarla.
   * Las partículas se dibujan de nuevo a la resolución de la imagen con su
   * estado actual (la animación no se reinicia) y se componen con el modo
   * de su preajuste.
   *
   * @param {ImageBuffer} base Resultado del pipeline a resolución completa.
   * @param {import('../particles/ParticleSystem.js').ParticleSystem} system Sistema de partículas.
   * @returns {ImageBuffer}
   */
  flatten(base, system) {
    const layer = new ImageBuffer(base.width, base.height);
    system.render(layer, base.width / system.bounds.width);
    return flattenLayers(base, layer, system.blendMode);
  }
}
