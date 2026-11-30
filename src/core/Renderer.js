/**
 * Dibujo de la imagen y presentación en pantalla.
 *
 * Mantiene las dos capas que comparten la resolución de la imagen (ver
 * CLAUDE.md, sección 3.4):
 * - capa de imagen: recibe el mapa de bits resultante con putImageData;
 * - capa de partículas: encima de la anterior, reservada para la animación.
 *
 * Un píxel de una capa corresponde exactamente al mismo píxel de la otra.
 * El tamaño en pantalla lo decide el CSS a partir de las variables
 * --image-width, --image-ratio y --zoom del escenario: en modo "ajustar"
 * la imagen cabe en el área visible; con zoom fijo mide W·zoom píxeles y
 * el área visible se desplaza.
 */

/** Niveles de zoom disponibles, como factor de escala de presentación. */
export const ZOOM_LEVELS = Object.freeze([0.25, 0.5, 1, 2, 4, 8, 16]);

/** Tolerancia relativa para no considerar "siguiente" el nivel en el que ya se está. */
const ZOOM_TOLERANCE = 0.001;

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
   * la resolución lógica. Cambiar width/height de un canvas borra su
   * contenido, por eso solo se reasignan cuando cambian realmente.
   *
   * @param {{width: number, height: number}} pixels Resolución del buffer a pintar.
   * @param {{width: number, height: number}} logical Resolución completa de la imagen.
   */
  resizeLayers(pixels, logical) {
    for (const [canvas, size] of [[this.imageCanvas, pixels], [this.particleCanvas, logical]]) {
      if (canvas.width !== size.width || canvas.height !== size.height) {
        canvas.width = size.width;
        canvas.height = size.height;
      }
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
}
