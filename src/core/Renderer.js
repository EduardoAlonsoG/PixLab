/**
 * Dibujo en canvas con dos capas superpuestas:
 * - capa de imagen: recibe el mapa de bits resultante con putImageData;
 * - capa de partículas: encima de la anterior, reservada para la animación.
 *
 * Ambas capas comparten siempre la misma resolución interna (la de la
 * imagen), de modo que un píxel de una corresponde exactamente al mismo
 * píxel de la otra. El tamaño en pantalla lo decide el CSS a partir de
 * las variables --image-width y --image-ratio del escenario.
 */
export class Renderer {
  /**
   * @param {object} layers
   * @param {HTMLElement} layers.stage Contenedor de ambas capas.
   * @param {HTMLCanvasElement} layers.imageCanvas Capa de imagen.
   * @param {HTMLCanvasElement} layers.particleCanvas Capa de partículas.
   */
  constructor({ stage, imageCanvas, particleCanvas }) {
    this.stage = stage;
    this.imageCanvas = imageCanvas;
    this.particleCanvas = particleCanvas;
    this.imageContext = imageCanvas.getContext('2d');
  }

  /**
   * Vuelca un buffer en la capa de imagen con putImageData, que copia los
   * píxeles tal cual, sin escalado ni interpolación por parte del navegador.
   *
   * @param {import('./ImageBuffer.js').ImageBuffer} buffer Imagen a mostrar.
   */
  drawImage(buffer) {
    this.resizeLayers(buffer.width, buffer.height);
    this.imageContext.putImageData(buffer.toImageData(), 0, 0);
  }

  /**
   * Ajusta la resolución interna de ambas capas y publica en CSS las
   * dimensiones de la imagen para su escalado de presentación.
   * Cambiar width/height de un canvas borra su contenido, por eso solo se
   * reasignan cuando las dimensiones cambian realmente.
   *
   * @param {number} width Ancho en píxeles.
   * @param {number} height Alto en píxeles.
   */
  resizeLayers(width, height) {
    for (const canvas of [this.imageCanvas, this.particleCanvas]) {
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
    }
    this.stage.style.setProperty('--image-width', `${width}px`);
    this.stage.style.setProperty('--image-ratio', String(width / height));
  }
}
