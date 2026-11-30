/**
 * Punto de entrada: conecta la interfaz con el pipeline y el renderizado.
 *
 * Flujo: un evento de la interfaz modifica la lista de operaciones del
 * pipeline → se agenda un recálculo para el siguiente cuadro → el pipeline
 * se aplica desde la imagen original → el resultado se pinta en el canvas.
 */
import { flattenOnto } from './core/compositing.js';
import { History } from './core/History.js';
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
import { CURVE_CHANNELS, applyToneCurve, isIdentityCurve } from './curves/toneCurve.js';
import { applyKernel, gaussianBlur, sobel } from './filters/convolution.js';
import { applyNoise } from './fractal/noise.js';
import { DEFAULT_LIGHTING, ShadingModel, shade } from './lighting/phong.js';
import { ParticleSystem } from './particles/ParticleSystem.js';
import { cropBuffer } from './transforms/crop.js';
import { isIdentityTransform, transformBuffer } from './transforms/geometry.js';
import { IDENTITY_CORNERS, isIdentityPerspective, rectifyPerspective } from './transforms/homography.js';
import { Interpolation, downsampleBox } from './transforms/sampling.js';
import {
  BLUR_SLIDER,
  COLOR_SLIDERS,
  GRAYSCALE_CONTROL,
  createColorControls,
  createConvolutionControls,
  createCurveControls,
  createExportControls,
  createLightingControls,
  createNoiseControls,
  createParticleControls,
  createTransformControls,
  renderOperationList,
} from './ui/controls.js';
import { CropTool } from './ui/cropTool.js';
import { HistogramView, computeHistogram } from './ui/histogram.js';
import { LightTool } from './ui/lightTool.js';
import { OverlayLayer } from './ui/overlay.js';
import { PerspectiveTool } from './ui/perspectiveTool.js';
import {
  ExportFormat,
  LARGE_IMAGE_SIDE,
  bindDropZone,
  bindFilePicker,
  exportImage,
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
  kernel: applyKernel,
  gaussian: gaussianBlur,
  sobel,
});

/** Claves de las operaciones únicas de las etapas geométricas. */
const CROP_KEY = 'crop';
const PERSPECTIVE_KEY = 'perspective';
const TRANSFORM_KEY = 'transform';

/** Clave de la operación única de iluminación. */
const LIGHTING_KEY = 'lighting';

/** Clave de la operación única de curva de tono. */
const TONE_CURVE_KEY = 'toneCurve';

/** Clave de la operación única de ruido fractal. */
const NOISE_KEY = 'noise';

/**
 * Previsualización reducida (CLAUDE.md, sección 4.6): mientras se arrastra
 * un deslizador, si el último cálculo completo excedió el presupuesto de
 * un cuadro fluido, el pipeline se aplica sobre una copia reducida cuyo
 * lado mayor no pasa de PREVIEW_MAX_SIDE. Al soltar se recalcula completo.
 */
const PREVIEW_MAX_SIDE = 1024;
const PREVIEW_BUDGET_MS = 50;

/**
 * Hasta este número de píxeles se memoriza el prefijo del pipeline también a
 * resolución completa (8 MB por resultado intermedio); por encima, solo en
 * la vista previa reducida.
 */
const MEMO_MAX_PIXELS = 2_100_000;

/** Fondo con el que se aplana la transparencia al exportar en un formato sin alfa (JPG). */
const EXPORT_BACKGROUND = Object.freeze([255, 255, 255]);

/** Sufijo del nombre de los archivos exportados. */
const EXPORT_SUFFIX = '-pixlab';

/** Etapas que se omiten mientras se selecciona el recorte: se elige sobre la imagen original. */
const CROP_PREVIEW_EXCLUDED = Object.freeze([OperationStage.CROP, OperationStage.PERSPECTIVE, OperationStage.GEOMETRY]);

/** Etapas que se omiten mientras se marcan las esquinas de la perspectiva: se eligen sobre la imagen recortada. */
const PERSPECTIVE_PREVIEW_EXCLUDED = Object.freeze([OperationStage.PERSPECTIVE, OperationStage.GEOMETRY]);

const elements = {
  dropZone: document.getElementById('drop-zone'),
  viewport: document.getElementById('viewport'),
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
  cropStart: document.getElementById('crop-start'),
  cropActions: document.getElementById('crop-actions'),
  cropConfirm: document.getElementById('crop-confirm'),
  cropCancel: document.getElementById('crop-cancel'),
  cropSize: document.getElementById('crop-size'),
  perspectiveStart: document.getElementById('perspective-start'),
  perspectiveActions: document.getElementById('perspective-actions'),
  perspectiveConfirm: document.getElementById('perspective-confirm'),
  perspectiveCancel: document.getElementById('perspective-cancel'),
  perspectiveReset: document.getElementById('perspective-reset'),
  zoomBar: document.getElementById('zoom-bar'),
  zoomValue: document.getElementById('zoom-value'),
  zoomIn: document.getElementById('zoom-in'),
  zoomOut: document.getElementById('zoom-out'),
  zoomActual: document.getElementById('zoom-actual'),
  zoomFit: document.getElementById('zoom-fit'),
  undoButton: document.getElementById('undo-button'),
  redoButton: document.getElementById('redo-button'),
  exportControls: document.getElementById('export-controls'),
  histogramSection: document.getElementById('histogram-section'),
  particleStats: document.getElementById('particle-stats'),
};

const renderer = new Renderer({
  viewport: elements.viewport,
  stage: elements.stage,
  imageCanvas: document.getElementById('image-layer'),
  particleCanvas: document.getElementById('particle-layer'),
});

const pipeline = new Pipeline();

/** Historial de deshacer y rehacer: estados serializados de la lista de operaciones. */
const history = new History();

const particles = new ParticleSystem();

const histogramView = new HistogramView(
  document.getElementById('histogram'),
  document.getElementById('histogram-stats'),
);

/** Último resultado pintado, para dibujar el histograma al desplegar su sección. */
let lastResult = null;

/** Nombre del archivo cargado sin extensión, base del nombre al exportar. */
let sourceName = 'imagen';

/**
 * Operación del pipeline asociada a cada control con estado activo
 * (deslizadores, selector, transformación y recorte): clave → id.
 */
const controlOperations = new Map();

/** Evita agendar más de un recálculo por cuadro. */
let renderScheduled = false;

/** Indica que el último recálculo falló, para limpiar el aviso cuando vuelva a funcionar. */
let renderFailed = false;

/** Copia reducida de la imagen original y su factor de reducción (null si no hace falta). */
let previewSource = null;
let previewFactor = 1;

/** true mientras el usuario arrastra un deslizador. */
let interacting = false;

/** Tiempo del último cálculo a resolución completa, en ms. */
let lastFullRenderMs = 0;

/**
 * Contador de cargas. Si el usuario elige otro archivo antes de que
 * termine de decodificarse el anterior, el resultado viejo se descarta.
 */
let loadSequence = 0;

const overlay = new OverlayLayer({
  canvas: document.getElementById('ui-layer'),
  viewport: elements.viewport,
  stage: elements.stage,
});

const perspectiveTool = new PerspectiveTool({ stage: elements.stage, overlay });

const cropTool = new CropTool({ stage: elements.stage, overlay }, (rect) => {
  elements.cropConfirm.disabled = !rect;
  elements.cropSize.textContent = rect ? `${rect.width} × ${rect.height} px desde (${rect.x}, ${rect.y})` : 'ninguna';
});

/** Porcentaje que corresponde a un factor de escala. */
const PERCENT = 100;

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
 * Indica si el próximo recálculo debe hacerse sobre la copia reducida:
 * solo mientras se arrastra, si existe la copia y si el cálculo completo
 * es demasiado lento para mantener la fluidez.
 *
 * @returns {boolean}
 */
function shouldPreview() {
  return interacting && previewSource !== null && lastFullRenderMs > PREVIEW_BUDGET_MS;
}

/**
 * Recalcula el pipeline desde la imagen original, lo pinta y actualiza
 * la lista de operaciones y el tiempo de cálculo. Mientras se selecciona
 * un recorte, se omiten las etapas geométricas. Durante el arrastre de un
 * deslizador puede trabajar sobre la copia reducida (shouldPreview).
 *
 * Si el pipeline falla (por ejemplo, una escala que excede el tamaño
 * máximo), el lienzo conserva el último resultado válido y se muestra el
 * motivo; la lista sigue disponible para corregir o quitar la operación.
 */
function render() {
  if (!pipeline.source) {
    return;
  }
  const operations = pipeline.orderedOperations();
  renderOperationList(elements.operationList, operations, removeOperation);

  let excludeStages = [];
  if (cropTool.active) {
    excludeStages = CROP_PREVIEW_EXCLUDED;
  } else if (perspectiveTool.active) {
    excludeStages = PERSPECTIVE_PREVIEW_EXCLUDED;
  }
  const preview = shouldPreview();
  const { width, height } = pipeline.source;
  const memoize = preview || width * height <= MEMO_MAX_PIXELS;
  const options = preview
    ? { excludeStages, source: previewSource, scale: 1 / previewFactor, memoize }
    : { excludeStages, memoize };
  let measured;
  try {
    measured = measure(() => pipeline.apply(options));
  } catch (error) {
    renderFailed = true;
    showStatus(error.message, 'error');
    return;
  }
  if (renderFailed) {
    renderFailed = false;
    showStatus('');
  }

  const { result, ms } = measured;
  if (preview) {
    // La vista previa se muestra al tamaño que tendrá el resultado completo
    const logical = { width: result.width * previewFactor, height: result.height * previewFactor };
    particles.setBounds(logical.width, logical.height);
    renderer.drawImage(result, logical);
    elements.pipelineTiming.textContent = `Vista previa 1/${previewFactor}: ${formatMs(ms)}`;
  } else {
    lastFullRenderMs = ms;
    particles.setBounds(result.width, result.height);
    renderer.drawImage(result);
    elements.pipelineTiming.textContent = operations.length > 0
      ? `Cálculo: ${formatMs(ms)} · ${result.width} × ${result.height} px`
      : '';
  }
  updateHistogram(result);
  updateZoomLabel();
}

/**
 * Recalcula el histograma del resultado mostrado (también el de la vista
 * previa reducida, que tiene la misma distribución aproximada). Si la
 * sección está plegada no se calcula: se hará al desplegarla.
 *
 * @param {ImageBuffer} result Resultado del pipeline.
 */
function updateHistogram(result) {
  lastResult = result;
  if (elements.histogramSection.open) {
    histogramView.draw(computeHistogram(result));
  }
}

/** Muestra en la barra de zoom la escala de presentación efectiva. */
function updateZoomLabel() {
  const percent = renderer.displayScale * PERCENT;
  elements.zoomValue.textContent = `${percent < 10 ? percent.toFixed(1) : Math.round(percent)} %`;
}

/**
 * Cambia el zoom de presentación; null vuelve al modo "ajustar".
 *
 * @param {number|null} zoom Factor de escala.
 */
function setZoom(zoom) {
  renderer.setZoom(zoom);
  updateZoomLabel();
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
 * Sincroniza la operación asociada a un control: la crea si no existe, la
 * actualiza en su misma posición si ya existe, o la quita si `params` es null.
 *
 * @param {string} key Clave del control en controlOperations.
 * @param {object|null} params Parámetros nuevos, o null para quitar la operación.
 * @param {object} definition
 * @param {string} definition.type Tipo de la operación.
 * @param {Function} definition.fn Función pura de la operación.
 * @param {string} definition.stage Etapa, uno de OperationStage.
 */
function syncOperation(key, params, { type, fn, stage }) {
  const id = controlOperations.get(key);
  if (params === null) {
    if (id !== undefined) {
      pipeline.removeOperation(id);
      controlOperations.delete(key);
    }
  } else if (id !== undefined) {
    pipeline.updateOperation(id, params);
  } else {
    controlOperations.set(key, pipeline.addOperation({ type, params, fn, stage }));
  }
  scheduleRender();
  recordHistory();
}

/**
 * Estado actual de la edición serializado: la lista de operaciones con la
 * clave del control al que pertenece cada una (null en las de aplicación
 * directa). Es todo lo necesario para reconstruir la imagen y el panel.
 *
 * @returns {string} JSON.
 */
function serializeState() {
  const keys = new Map([...controlOperations].map(([key, id]) => [id, key]));
  return JSON.stringify(pipeline.snapshot().map((operation) => ({ ...operation, key: keys.get(operation.id) ?? null })));
}

/**
 * Registra el estado en el historial, salvo durante un arrastre: los pasos
 * intermedios no se guardan, solo el estado al soltar.
 */
function recordHistory() {
  if (!interacting && pipeline.source) {
    history.push(serializeState());
    updateHistoryButtons();
  }
}

/** Habilita los botones de deshacer y rehacer según el historial. */
function updateHistoryButtons() {
  elements.undoButton.disabled = !history.canUndo;
  elements.redoButton.disabled = !history.canRedo;
}

/**
 * Sincroniza un control de píxel (deslizador o selector de color o de
 * convolución) con su operación. `toParam` convierte el valor del control
 * a la unidad del filtro cuando difieren (por ejemplo, décimas de σ).
 *
 * @param {{type: string, param: string, toParam?: (value: number) => number}} descriptor Control que cambió.
 * @param {number|string|null} value Valor nuevo, o null si se desactivó.
 */
function handlePixelControlChange(descriptor, value) {
  const paramValue = descriptor.toParam && value !== null ? descriptor.toParam(value) : value;
  syncOperation(descriptor.type, paramValue === null ? null : { [descriptor.param]: paramValue }, {
    type: descriptor.type,
    fn: PIXEL_OPERATIONS[descriptor.type],
    stage: OperationStage.PIXEL,
  });
}

/**
 * Sincroniza la transformación afín: una sola operación para rotación,
 * reflexión, escala y sesgado, que desaparece cuando todo vuelve a la identidad.
 *
 * @param {object} params Parámetros de transformBuffer.
 */
function handleTransformChange(params) {
  syncOperation(TRANSFORM_KEY, isIdentityTransform(params) ? null : params, {
    type: TRANSFORM_KEY,
    fn: transformBuffer,
    stage: OperationStage.GEOMETRY,
  });
}

/**
 * Devuelve un control a su estado inicial cuando se quita su operación
 * desde la lista.
 *
 * @param {string} key Clave del control.
 */
function resetControl(key) {
  if (key === TRANSFORM_KEY) {
    transformControls.reset();
  } else if (key === LIGHTING_KEY) {
    resetLighting();
  } else if (key === TONE_CURVE_KEY) {
    curveControls.reset();
  } else if (key === NOISE_KEY) {
    noiseControls.reset();
  } else if (key !== CROP_KEY && key !== PERSPECTIVE_KEY) {
    colorControls.display(key, null);
    convolutionControls.display(key, null);
  }
}

/**
 * Quita una operación desde la lista. Si pertenecía a un control con
 * estado, el control vuelve a su valor inicial.
 *
 * @param {number} id Identificador de la operación.
 */
function removeOperation(id) {
  pipeline.removeOperation(id);
  for (const [key, operationId] of controlOperations) {
    if (operationId === id) {
      controlOperations.delete(key);
      resetControl(key);
    }
  }
  scheduleRender();
  recordHistory();
}

/**
 * Entra al modo de recorte: la imagen se muestra sin transformaciones
 * geométricas y, si ya había un recorte, se muestra como selección inicial.
 */
function startCrop() {
  // La guía de recorte, las esquinas de la perspectiva y el manejador de la
  // luz comparten la capa de interfaz: solo uno a la vez
  if (perspectiveTool.active) {
    finishPerspective();
  }
  if (lightTool.active) {
    lightTool.stop();
  }
  const cropId = controlOperations.get(CROP_KEY);
  const current = pipeline.orderedOperations().find((operation) => operation.id === cropId);
  cropTool.start(pipeline.source.width, pipeline.source.height, current?.params ?? null);
  elements.cropStart.hidden = true;
  elements.cropActions.hidden = false;
  scheduleRender();
}

/** Sale del modo de recorte sin cambiar el pipeline. */
function finishCrop() {
  cropTool.stop();
  elements.cropStart.hidden = false;
  elements.cropActions.hidden = true;
  updateLightTool();
  scheduleRender();
}

/**
 * Aplica la selección como operación de recorte. Seleccionar la imagen
 * completa equivale a no recortar, así que quita la operación.
 */
function confirmCrop() {
  const rect = cropTool.selection;
  if (!rect) {
    return;
  }
  const { width, height } = pipeline.source;
  const isFullImage = rect.x === 0 && rect.y === 0 && rect.width === width && rect.height === height;
  syncOperation(CROP_KEY, isFullImage ? null : rect, { type: CROP_KEY, fn: cropBuffer, stage: OperationStage.CROP });
  finishCrop();
}

/**
 * Entra al modo de perspectiva: la imagen se muestra recortada pero sin
 * perspectiva ni transformación afín, y las esquinas parten de la
 * corrección actual o de las esquinas de la imagen.
 */
function startPerspective() {
  if (cropTool.active) {
    finishCrop();
  }
  if (lightTool.active) {
    lightTool.stop();
  }
  const id = controlOperations.get(PERSPECTIVE_KEY);
  const current = pipeline.orderedOperations().find((operation) => operation.id === id);
  perspectiveTool.start(current?.params.corners ?? null);
  elements.perspectiveStart.hidden = true;
  elements.perspectiveActions.hidden = false;
  scheduleRender();
}

/** Sale del modo de perspectiva sin cambiar el pipeline. */
function finishPerspective() {
  perspectiveTool.stop();
  elements.perspectiveStart.hidden = false;
  elements.perspectiveActions.hidden = true;
  updateLightTool();
  scheduleRender();
}

/**
 * Aplica las esquinas como operación de perspectiva. Las esquinas de la
 * imagen completa equivalen a no corregir, así que quitan la operación.
 * Se interpola siempre con bilineal: la rectificación amplía la zona
 * lejana y el vecino más cercano la mostraría en bloques.
 */
function confirmPerspective() {
  const params = { corners: perspectiveTool.corners, interpolation: Interpolation.BILINEAR };
  syncOperation(PERSPECTIVE_KEY, isIdentityPerspective(params) ? null : params, {
    type: PERSPECTIVE_KEY,
    fn: rectifyPerspective,
    stage: OperationStage.PERSPECTIVE,
  });
  finishPerspective();
}

/** Cierra la herramienta de recorte o de perspectiva que esté abierta. */
function finishTools() {
  if (cropTool.active) {
    finishCrop();
  }
  if (perspectiveTool.active) {
    finishPerspective();
  }
}

/** Quita todas las operaciones y devuelve los controles a su estado inicial. */
function resetOperations() {
  finishTools();
  pipeline.clear();
  controlOperations.clear();
  colorControls.resetAll();
  convolutionControls.resetAll();
  transformControls.reset();
  curveControls.reset();
  noiseControls.reset();
  resetLighting();
  scheduleRender();
  recordHistory();
}

/**
 * Agrega una operación de píxel de aplicación directa (botón).
 *
 * @param {{type: string, params: object}} filter
 */
function addPixelFilter(filter) {
  pipeline.addOperation({
    type: filter.type,
    params: filter.params,
    fn: PIXEL_OPERATIONS[filter.type],
    stage: OperationStage.PIXEL,
  });
  scheduleRender();
  recordHistory();
}

const colorControls = createColorControls({
  slidersContainer: document.getElementById('color-sliders'),
  variantsContainer: document.getElementById('color-variants'),
  filtersContainer: document.getElementById('color-filters'),
  onControlChange: handlePixelControlChange,
  onFilter: addPixelFilter,
});

const convolutionControls = createConvolutionControls({
  slidersContainer: document.getElementById('convolution-sliders'),
  filtersContainer: document.getElementById('convolution-filters'),
  onControlChange: handlePixelControlChange,
  onFilter: addPixelFilter,
});

/**
 * Muestra las estadísticas de la animación de partículas.
 *
 * @param {{fps: number, frameMs: number, count: number}} stats
 */
function showParticleStats({ fps, frameMs, count }) {
  elements.particleStats.textContent =
    `${count} partículas · ${Math.round(fps)} fps · ${formatMs(frameMs)} por cuadro`;
}

/**
 * Activa un preajuste de partículas o detiene la animación.
 *
 * @param {string|null} presetKey Clave del preajuste, o null para ninguno.
 */
function selectParticlePreset(presetKey) {
  particles.configure(presetKey);
  particles.prewarm();
  if (presetKey) {
    renderer.startParticleLoop(particles, showParticleStats);
  } else {
    renderer.stopParticleLoop();
    elements.particleStats.textContent = '';
  }
}

/**
 * Exporta el resultado a resolución completa: recalcula el pipeline sin
 * vista previa, compone las partículas con su estado actual si se pidió
 * y, para JPG, aplana la transparencia sobre blanco.
 *
 * @param {{format: string, quality: number, includeParticles: boolean}} settings
 */
async function exportResult({ format, quality, includeParticles }) {
  showStatus('Exportando…');
  try {
    let buffer = pipeline.apply();
    if (includeParticles && particles.preset) {
      buffer = renderer.flatten(buffer, particles);
    }
    const exportFormat = ExportFormat[format];
    if (exportFormat === ExportFormat.JPEG) {
      buffer = flattenOnto(buffer, EXPORT_BACKGROUND);
    }
    const baseName = `${sourceName}${EXPORT_SUFFIX}`;
    await exportImage(buffer, { format: exportFormat, quality, baseName });
    showStatus(`Exportado: ${baseName}.${exportFormat.extension} (${buffer.width} × ${buffer.height} px)`, 'success');
  } catch (error) {
    showStatus(error.message, 'error');
  }
}

createParticleControls({
  select: document.getElementById('particle-preset'),
  slidersContainer: document.getElementById('particle-sliders'),
  onPresetChange: selectParticlePreset,
  onDensityChange: (density) => {
    particles.density = density;
  },
});

createExportControls({
  format: document.getElementById('export-format'),
  qualityContainer: document.getElementById('export-quality'),
  includeParticles: document.getElementById('export-particles'),
  button: document.getElementById('export-button'),
  onExport: exportResult,
});

/** Posición relativa de la luz (0 a 1) y parámetros del modelo, o null si está desactivada. */
let lightPosition = { x: DEFAULT_LIGHTING.lightX, y: DEFAULT_LIGHTING.lightY };
let lightingModel = null;

/**
 * Sincroniza la operación de iluminación con el modelo y la posición de
 * la luz, y muestra u oculta su manejador.
 */
function syncLighting() {
  const params = lightingModel
    ? { ...DEFAULT_LIGHTING, ...lightingModel, lightX: lightPosition.x, lightY: lightPosition.y }
    : null;
  syncOperation(LIGHTING_KEY, params, { type: LIGHTING_KEY, fn: shade, stage: OperationStage.PIXEL });
  updateLightTool();
}

/**
 * El manejador de la luz se muestra mientras la iluminación esté activa,
 * no se esté recortando y el modo no sea el mapa de normales (que no
 * depende de la luz).
 */
function updateLightTool() {
  const visible = lightingModel !== null && !cropTool.active && !perspectiveTool.active &&
    lightingModel.model !== ShadingModel.NORMALS;
  if (visible && !lightTool.active) {
    lightTool.start(lightPosition);
  } else if (!visible && lightTool.active) {
    lightTool.stop();
  }
}

/** Desactiva la iluminación y devuelve sus controles al estado inicial. */
function resetLighting() {
  lightingControls.reset();
  lightingModel = null;
  lightPosition = { x: DEFAULT_LIGHTING.lightX, y: DEFAULT_LIGHTING.lightY };
  updateLightTool();
}

const lightTool = new LightTool({ stage: elements.stage, overlay }, {
  onMove: (x, y) => {
    lightPosition = { x, y };
    syncLighting();
  },
  onDragStart: () => {
    interacting = true;
  },
  onDragEnd: () => {
    interacting = false;
    scheduleRender();
    recordHistory();
  },
});

const lightingControls = createLightingControls({
  container: document.getElementById('lighting-controls'),
  onChange: (params) => {
    lightingModel = params;
    syncLighting();
  },
});

/**
 * Sincroniza la curva de tono: una sola operación con las cuatro curvas,
 * que desaparece cuando todas vuelven a la identidad. Mientras se arrastra
 * un punto se usa la vista previa, igual que con los deslizadores.
 *
 * @param {object} params Parámetros de applyToneCurve.
 * @param {boolean} dragging true mientras se arrastra un punto de control.
 */
function handleCurveChange(params, dragging) {
  interacting = dragging;
  const identity = CURVE_CHANNELS.every((channel) => isIdentityCurve(params[channel]));
  syncOperation(TONE_CURVE_KEY, identity ? null : params, {
    type: TONE_CURVE_KEY,
    fn: applyToneCurve,
    stage: OperationStage.PIXEL,
  });
}

const curveControls = createCurveControls({
  canvas: document.getElementById('curve-editor'),
  channels: document.getElementById('curve-channels'),
  method: document.getElementById('curve-method'),
  resetButton: document.getElementById('curve-reset'),
  onChange: handleCurveChange,
});

const noiseControls = createNoiseControls({
  container: document.getElementById('noise-controls'),
  onChange: (params) => {
    syncOperation(NOISE_KEY, params, { type: NOISE_KEY, fn: applyNoise, stage: OperationStage.PIXEL });
  },
});

const transformControls = createTransformControls({
  container: document.getElementById('transform-controls'),
  onChange: handleTransformChange,
});

/** Función de cada tipo de operación, para reconstruir el pipeline desde un estado guardado. */
const OPERATION_FUNCTIONS = Object.freeze({
  ...PIXEL_OPERATIONS,
  [CROP_KEY]: cropBuffer,
  [PERSPECTIVE_KEY]: rectifyPerspective,
  [TRANSFORM_KEY]: transformBuffer,
  [LIGHTING_KEY]: shade,
  [TONE_CURVE_KEY]: applyToneCurve,
  [NOISE_KEY]: applyNoise,
});

/**
 * Restaura un estado del historial: reconstruye la lista de operaciones del
 * pipeline y muestra en cada control del panel el valor de su operación,
 * sin disparar eventos (que generarían operaciones nuevas).
 *
 * @param {string} state Estado serializado por serializeState().
 */
function restoreState(state) {
  finishTools();
  const operations = JSON.parse(state);
  pipeline.restore(operations, (type) => OPERATION_FUNCTIONS[type]);
  controlOperations.clear();
  for (const { key, id } of operations) {
    if (key) {
      controlOperations.set(key, id);
    }
  }
  const paramsOf = (key) => operations.find((operation) => operation.key === key)?.params ?? null;
  for (const { type } of [...COLOR_SLIDERS, GRAYSCALE_CONTROL]) {
    colorControls.display(type, paramsOf(type));
  }
  convolutionControls.display(BLUR_SLIDER.type, paramsOf(BLUR_SLIDER.type));
  transformControls.display(paramsOf(TRANSFORM_KEY));
  curveControls.display(paramsOf(TONE_CURVE_KEY));
  noiseControls.display(paramsOf(NOISE_KEY));

  const lighting = paramsOf(LIGHTING_KEY);
  lightingControls.display(lighting);
  lightingModel = lighting;
  lightPosition = lighting
    ? { x: lighting.lightX, y: lighting.lightY }
    : { x: DEFAULT_LIGHTING.lightX, y: DEFAULT_LIGHTING.lightY };
  // Se reinicia el manejador para que aparezca en la posición restaurada
  if (lightTool.active) {
    lightTool.stop();
  }
  updateLightTool();

  scheduleRender();
  updateHistoryButtons();
}

/** Deshace el último cambio. */
function undo() {
  const state = history.undo();
  if (state !== null) {
    restoreState(state);
  }
}

/** Rehace el último cambio deshecho. */
function redo() {
  const state = history.redo();
  if (state !== null) {
    restoreState(state);
  }
}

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
    sourceName = file.name.replace(/\.[^.]+$/, '');
    particles.clear();
    finishTools();
    pipeline.setSource(sourceBuffer);
    previewFactor = Math.ceil(Math.max(sourceBuffer.width, sourceBuffer.height) / PREVIEW_MAX_SIDE);
    previewSource = previewFactor > 1 ? downsampleBox(sourceBuffer, previewFactor) : null;
    lastFullRenderMs = 0;
    controlOperations.clear();
    colorControls.resetAll();
    convolutionControls.resetAll();
    transformControls.reset();
    curveControls.reset();
    noiseControls.reset();
    resetLighting();
    history.reset(serializeState());
    updateHistoryButtons();
    renderFailed = false;
    // La sección se muestra antes del primer cálculo para que su canvas tenga tamaño
    elements.histogramSection.hidden = false;
    render();

    elements.emptyState.hidden = true;
    elements.stage.hidden = false;
    elements.zoomBar.hidden = false;
    elements.exportControls.hidden = false;
    setZoom(null);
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
elements.undoButton.addEventListener('click', undo);
elements.redoButton.addEventListener('click', redo);
elements.histogramSection.addEventListener('toggle', () => {
  if (elements.histogramSection.open && lastResult) {
    histogramView.draw(computeHistogram(lastResult));
  }
});
elements.cropStart.addEventListener('click', startCrop);
elements.cropConfirm.addEventListener('click', confirmCrop);
elements.cropCancel.addEventListener('click', finishCrop);
elements.perspectiveStart.addEventListener('click', startPerspective);
elements.perspectiveConfirm.addEventListener('click', confirmPerspective);
elements.perspectiveCancel.addEventListener('click', finishPerspective);
elements.perspectiveReset.addEventListener('click', () => perspectiveTool.setCorners(IDENTITY_CORNERS));
elements.zoomIn.addEventListener('click', () => setZoom(renderer.nextZoomLevel(1)));
elements.zoomOut.addEventListener('click', () => setZoom(renderer.nextZoomLevel(-1)));
elements.zoomActual.addEventListener('click', () => setZoom(1));
elements.zoomFit.addEventListener('click', () => setZoom(null));
// En modo "ajustar" la escala efectiva cambia con el tamaño de la ventana
new ResizeObserver(updateZoomLabel).observe(elements.viewport);

// Arrastre de deslizadores: 'input' llega en cada movimiento y 'change' al soltar.
// Se escuchan en fase de captura para marcar el arrastre ANTES de que el
// manejador del deslizador modifique el pipeline (y registre el historial).
elements.editingControls.addEventListener('input', (event) => {
  if (event.target.type === 'range') {
    interacting = true;
  }
}, true);
elements.editingControls.addEventListener('change', (event) => {
  if (event.target.type === 'range' && interacting) {
    interacting = false;
    scheduleRender();
    recordHistory();
  }
}, true);

// Atajos: Enter aplica y Esc cancela el recorte o la perspectiva; Ctrl+Z deshace y Ctrl+Y o Ctrl+Mayús+Z rehacen
document.addEventListener('keydown', (event) => {
  const tool = cropTool.active
    ? { confirm: confirmCrop, cancel: finishCrop }
    : perspectiveTool.active ? { confirm: confirmPerspective, cancel: finishPerspective } : null;
  if (tool) {
    if (event.key === 'Enter') {
      event.preventDefault();
      tool.confirm();
    } else if (event.key === 'Escape') {
      tool.cancel();
    }
    return;
  }
  if (!(event.ctrlKey || event.metaKey) || !pipeline.source) {
    return;
  }
  const key = event.key.toLowerCase();
  if (key === 'z' && !event.shiftKey) {
    event.preventDefault();
    undo();
  } else if (key === 'y' || (key === 'z' && event.shiftKey)) {
    event.preventDefault();
    redo();
  }
});
