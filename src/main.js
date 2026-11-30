/**
 * Punto de entrada: conecta la interfaz con el núcleo de la aplicación.
 * En esta fase cubre la carga de la imagen original y su visualización.
 */
import { ImageBuffer } from './core/ImageBuffer.js';
import { Renderer } from './core/Renderer.js';
import {
  LARGE_IMAGE_SIDE,
  bindDropZone,
  bindFilePicker,
  formatBytes,
  isLargeImage,
  loadImageElement,
  validateImageFile,
} from './ui/fileIO.js';

const elements = {
  dropZone: document.getElementById('drop-zone'),
  stage: document.getElementById('stage'),
  emptyState: document.getElementById('empty-state'),
  openButton: document.getElementById('open-button'),
  fileInput: document.getElementById('file-input'),
  info: document.getElementById('image-info'),
  infoName: document.getElementById('info-name'),
  infoDimensions: document.getElementById('info-dimensions'),
  infoSize: document.getElementById('info-size'),
  status: document.getElementById('status'),
};

const renderer = new Renderer({
  stage: elements.stage,
  imageCanvas: document.getElementById('image-layer'),
  particleCanvas: document.getElementById('particle-layer'),
});

/**
 * Contador de cargas. Si el usuario elige otro archivo antes de que
 * termine de decodificarse el anterior, el resultado viejo se descarta.
 */
let loadSequence = 0;

/**
 * Muestra un mensaje en la línea de estado del panel.
 *
 * @param {string} message Texto a mostrar; cadena vacía para ocultarlo.
 * @param {'info'|'success'|'warning'|'error'} [tone='info'] Tono visual.
 */
function showStatus(message, tone = 'info') {
  elements.status.textContent = message;
  elements.status.dataset.tone = tone;
}

/**
 * Actualiza la ficha con los datos del archivo y del buffer cargado.
 *
 * @param {File} file Archivo de origen.
 * @param {ImageBuffer} buffer Buffer con la imagen original.
 */
function showImageInfo(file, buffer) {
  elements.infoName.textContent = file.name;
  elements.infoDimensions.textContent = `${buffer.width} × ${buffer.height} px`;
  elements.infoSize.textContent = formatBytes(file.size);
  elements.info.hidden = false;
}

/**
 * Flujo completo de carga: valida el archivo, lo decodifica, extrae su
 * mapa de bits a resolución original y lo pinta en la capa de imagen.
 *
 * @param {File} file Archivo elegido o soltado por el usuario.
 */
async function handleFile(file) {
  const error = validateImageFile(file);
  if (error) {
    showStatus(error, 'error');
    return;
  }

  const ticket = ++loadSequence;
  showStatus(`Cargando ${file.name}…`);

  try {
    const image = await loadImageElement(file);
    if (ticket !== loadSequence) {
      return;
    }

    const sourceBuffer = ImageBuffer.fromImageElement(image);
    renderer.drawImage(sourceBuffer);

    elements.emptyState.hidden = true;
    elements.stage.hidden = false;
    showImageInfo(file, sourceBuffer);

    if (isLargeImage(sourceBuffer.width, sourceBuffer.height)) {
      showStatus(
        `Imagen de más de ${LARGE_IMAGE_SIDE} px por lado: las operaciones serán más lentas.`,
        'warning',
      );
    } else {
      showStatus('Imagen cargada.', 'success');
    }
  } catch (loadError) {
    if (ticket === loadSequence) {
      showStatus(loadError.message, 'error');
    }
  }
}

bindFilePicker(elements.openButton, elements.fileInput, handleFile);
bindDropZone(elements.dropZone, handleFile);
