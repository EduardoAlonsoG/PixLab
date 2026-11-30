/**
 * Punto de entrada: conecta la interfaz con el pipeline y el renderizado.
 *
 * Flujo: un evento de la interfaz modifica la lista de operaciones del
 * pipeline → se agenda un recálculo para el siguiente cuadro → el pipeline
 * se aplica desde la imagen original → el resultado se pinta en el canvas.
 */
import { ImageBuffer } from './core/ImageBuffer.js';
import { OperationStage, Pipeline } from './core/Pipeline.js';
import { Renderer } from './core/Renderer.js';
import {
  brightness,
  contrast,
  grayscale,
  invert,
  posterize,
  saturation,
  sepia,
  threshold,
} from './filters/color.js';
import { createColorControls, renderOperationList } from './ui/controls.js';
import {
  LARGE_IMAGE_SIDE,
  bindDropZone,
  bindFilePicker,
  formatBytes,
  isLargeImage,
  loadImageElement,
  validateImageFile,
} from './ui/fileIO.js';
import { formatMs, measure } from './utils/perf.js';

/** Función de filtro para cada tipo de operación de píxel. */
const PIXEL_OPERATIONS = Object.freeze({
  brightness,
  contrast,
  saturation,
  threshold,
  posterize,
  grayscale,
  sepia,
  invert,
});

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
  editingControls: document.getElementById('editing-controls'),
  operationList: document.getElementById('operation-list'),
  pipelineTiming: document.getElementById('pipeline-timing'),
  resetButton: document.getElementById('reset-button'),
};

const renderer = new Renderer({
  stage: elements.stage,
  imageCanvas: document.getElementById('image-layer'),
  particleCanvas: document.getElementById('particle-layer'),
});

const pipeline = new Pipeline();

/** Operación del pipeline asociada a cada control con estado activo: tipo → id. */
const controlOperations = new Map();

/** Evita agendar más de un recálculo por cuadro. */
let renderScheduled = false;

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
 * Recalcula el pipeline desde la imagen original, lo pinta y actualiza
 * la lista de operaciones y el tiempo de cálculo.
 */
function render() {
  if (!pipeline.source) {
    return;
  }
  const { result, ms } = measure(() => pipeline.apply());
  renderer.drawImage(result);

  const operations = pipeline.orderedOperations();
  renderOperationList(elements.operationList, operations, removeOperation);
  elements.pipelineTiming.textContent = operations.length > 0 ? `Cálculo: ${formatMs(ms)}` : '';
}

/**
 * Agenda un recálculo para el siguiente cuadro de animación. Varios
 * eventos `input` de un deslizador dentro del mismo cuadro producen un
 * solo recálculo, lo que mantiene fluida la previsualización en vivo.
 */
function scheduleRender() {
  if (renderScheduled) {
    return;
  }
  renderScheduled = true;
  requestAnimationFrame(() => {
    renderScheduled = false;
    render();
  });
}

/**
 * Agrega una operación de color o convolución al pipeline.
 *
 * @param {string} type Clave de PIXEL_OPERATIONS.
 * @param {object} params Parámetros del filtro.
 * @returns {number} Identificador de la operación.
 */
function addPixelOperation(type, params) {
  return pipeline.addOperation({ type, params, fn: PIXEL_OPERATIONS[type], stage: OperationStage.PIXEL });
}

/**
 * Sincroniza un control con estado (deslizador o selector) con su
 * operación: la crea al activarse, la actualiza en su misma posición al
 * cambiar de valor y la quita al volver al neutro o desactivarse.
 *
 * @param {{type: string, param: string}} descriptor Control que cambió.
 * @param {number|string|null} value Valor nuevo, o null si se desactivó.
 */
function handleControlChange(descriptor, value) {
  const id = controlOperations.get(descriptor.type);
  if (value === null) {
    if (id !== undefined) {
      pipeline.removeOperation(id);
      controlOperations.delete(descriptor.type);
    }
  } else if (id !== undefined) {
    pipeline.updateOperation(id, { [descriptor.param]: value });
  } else {
    controlOperations.set(descriptor.type, addPixelOperation(descriptor.type, { [descriptor.param]: value }));
  }
  scheduleRender();
}

/**
 * Quita una operación desde la lista. Si pertenecía a un control con
 * estado, el control vuelve a su valor inicial.
 *
 * @param {number} id Identificador de la operación.
 */
function removeOperation(id) {
  pipeline.removeOperation(id);
  for (const [type, operationId] of controlOperations) {
    if (operationId === id) {
      controlOperations.delete(type);
      colorControls.resetControl(type);
    }
  }
  scheduleRender();
}

/** Quita todas las operaciones y devuelve los controles a su estado inicial. */
function resetOperations() {
  pipeline.clear();
  controlOperations.clear();
  colorControls.resetAll();
  scheduleRender();
}

const colorControls = createColorControls({
  slidersContainer: document.getElementById('color-sliders'),
  variantsContainer: document.getElementById('color-variants'),
  filtersContainer: document.getElementById('color-filters'),
  onControlChange: handleControlChange,
  onFilter: (filter) => {
    addPixelOperation(filter.type, filter.params);
    scheduleRender();
  },
});

/**
 * Flujo completo de carga: valida el archivo, lo decodifica, extrae su
 * mapa de bits a resolución original y lo fija como origen del pipeline.
 * Cargar una imagen nueva descarta las operaciones de la anterior.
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
    pipeline.setSource(sourceBuffer);
    controlOperations.clear();
    colorControls.resetAll();
    render();

    elements.emptyState.hidden = true;
    elements.stage.hidden = false;
    elements.editingControls.disabled = false;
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
elements.resetButton.addEventListener('click', resetOperations);
