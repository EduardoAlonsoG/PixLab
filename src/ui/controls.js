/**
 * Panel de controles: construye los deslizadores, el selector de escala de
 * grises y los botones de filtros, y dibuja la lista de operaciones aplicadas. Este módulo solo traduce
 * eventos de la interfaz en llamadas a callbacks; no conoce el pipeline.
 */
import { ADJUSTMENT_RANGE, POSTERIZE_RANGE, SATURATION_RANGE } from '../filters/color.js';
import { SobelMode } from '../filters/convolution.js';
import { KERNELS, gaussianRadius } from '../filters/kernels.js';
import { CurveMethod, isIdentityCurve } from '../curves/toneCurve.js';
import { DEFAULT_NOISE, NoiseBlend } from '../fractal/noise.js';
import { DEFAULT_LIGHTING, ShadingModel } from '../lighting/phong.js';
import { CurveEditor } from './curveEditor.js';
import { PRESETS } from '../particles/presets.js';
import { Interpolation } from '../transforms/sampling.js';
import { CHANNEL_MAX, CHANNEL_MIN } from '../utils/clamp.js';

/** Umbral inicial del deslizador de binarización: gris medio. */
const DEFAULT_THRESHOLD = 128;

/** Niveles iniciales de posterización: efecto visible sin ser extremo. */
const DEFAULT_POSTERIZE_LEVELS = 4;

/** Máximo de niveles en el deslizador: por encima el efecto es imperceptible. */
const POSTERIZE_SLIDER_MAX = 32;

/**
 * Formatea un número con signo explícito: +40, −20, 0.
 *
 * @param {number} value
 * @returns {string}
 */
function signed(value) {
  if (value > 0) {
    return `+${value}`;
  }
  return value < 0 ? `−${Math.abs(value)}` : '0';
}

/**
 * Deslizadores de ajuste de color.
 * - Con `neutral`: la operación existe solo mientras el valor difiere del
 *   neutro (en el neutro el filtro es la identidad).
 * - Con `toggle`: el filtro no tiene valor identidad (umbral,
 *   posterización), así que se activa con una casilla.
 */
export const COLOR_SLIDERS = Object.freeze([
  {
    type: 'brightness', label: 'Brillo', param: 'amount',
    min: ADJUSTMENT_RANGE.min, max: ADJUSTMENT_RANGE.max, initial: 0, neutral: 0, format: signed,
  },
  {
    type: 'contrast', label: 'Contraste', param: 'amount',
    min: ADJUSTMENT_RANGE.min, max: ADJUSTMENT_RANGE.max, initial: 0, neutral: 0, format: signed,
  },
  {
    type: 'saturation', label: 'Saturación', param: 'amount',
    min: SATURATION_RANGE.min, max: SATURATION_RANGE.max, initial: 0, neutral: 0,
    format: (value) => `${signed(value)} %`,
  },
  {
    type: 'threshold', label: 'Umbral', param: 'level',
    min: CHANNEL_MIN, max: CHANNEL_MAX, initial: DEFAULT_THRESHOLD, toggle: true, format: String,
  },
  {
    type: 'posterize', label: 'Posterización', param: 'levels',
    min: POSTERIZE_RANGE.min, max: POSTERIZE_SLIDER_MAX, initial: DEFAULT_POSTERIZE_LEVELS, toggle: true,
    format: (value) => `${value} niveles`,
  },
]);

/**
 * Escala de grises con variante seleccionable. Se activa con una casilla;
 * cambiar la variante con el filtro activo actualiza la operación en su
 * mismo lugar, lo que permite comparar las tres ponderaciones al instante.
 */
export const GRAYSCALE_CONTROL = Object.freeze({
  type: 'grayscale',
  label: 'Escala de grises',
  param: 'standard',
  initial: 'bt601',
  options: Object.freeze([
    { value: 'bt601', label: 'BT.601' },
    { value: 'bt709', label: 'BT.709' },
    { value: 'average', label: 'Promedio' },
  ]),
});

/** Filtros de aplicación directa: cada clic agrega una operación. */
export const COLOR_FILTERS = Object.freeze([
  { type: 'sepia', params: {}, label: 'Sepia' },
  { type: 'invert', params: {}, label: 'Negativo' },
]);

const GRAYSCALE_NAMES = Object.freeze(
  Object.fromEntries(GRAYSCALE_CONTROL.options.map(({ value, label }) => [value, label])),
);

/** Los deslizadores de escala y sesgado trabajan en centésimas (100 = factor 1). */
const HUNDREDTHS = 100;

/** Rango de los deslizadores de escala, en porcentaje. */
const SCALE_PERCENT_RANGE = Object.freeze({ min: 10, max: 200 });

/**
 * Límite del sesgado, en centésimas: ±0.75 mantiene la matriz de sesgado
 * lejos de ser singular, pues su determinante es 1 − shx·shy ≥ 0.4375.
 */
const SHEAR_LIMIT_HUNDREDTHS = 75;

/** Paso de los botones de giro rápido, en grados. */
const QUARTER_TURN_DEGREES = 90;

const HALF_TURN_DEGREES = 180;
const FULL_TURN_DEGREES = 360;

/**
 * Deslizadores de la transformación afín. Todos modifican una sola
 * operación del pipeline (CLAUDE.md, sección 3.2), así que `neutral` es
 * el valor identidad de cada parámetro.
 */
export const TRANSFORM_SLIDERS = Object.freeze([
  {
    type: 'rotation', label: 'Rotación', min: -HALF_TURN_DEGREES, max: HALF_TURN_DEGREES,
    initial: 0, neutral: 0, format: (value) => `${value}°`,
  },
  {
    type: 'scaleX', label: 'Escala X', min: SCALE_PERCENT_RANGE.min, max: SCALE_PERCENT_RANGE.max,
    initial: HUNDREDTHS, neutral: HUNDREDTHS,
    format: (value) => `${value} %`,
  },
  {
    type: 'scaleY', label: 'Escala Y', min: SCALE_PERCENT_RANGE.min, max: SCALE_PERCENT_RANGE.max,
    initial: HUNDREDTHS, neutral: HUNDREDTHS,
    format: (value) => `${value} %`,
  },
  {
    type: 'shearX', label: 'Sesgado X', min: -SHEAR_LIMIT_HUNDREDTHS, max: SHEAR_LIMIT_HUNDREDTHS,
    initial: 0, neutral: 0,
    format: (value) => (value / HUNDREDTHS).toFixed(2),
  },
  {
    type: 'shearY', label: 'Sesgado Y', min: -SHEAR_LIMIT_HUNDREDTHS, max: SHEAR_LIMIT_HUNDREDTHS,
    initial: 0, neutral: 0,
    format: (value) => (value / HUNDREDTHS).toFixed(2),
  },
]);

/** Nombres de los métodos de interpolación para la interfaz. */
const INTERPOLATION_NAMES = Object.freeze({
  [Interpolation.BILINEAR]: 'Bilineal',
  [Interpolation.NEAREST]: 'Vecino más cercano',
});

/**
 * Lleva un ángulo al intervalo [−180, 180).
 *
 * Fórmula: θ' = ((θ + 180) mod 360 + 360) mod 360 − 180
 *
 * @param {number} degrees
 * @returns {number}
 */
function wrapDegrees(degrees) {
  return ((((degrees + HALF_TURN_DEGREES) % FULL_TURN_DEGREES) + FULL_TURN_DEGREES) % FULL_TURN_DEGREES)
    - HALF_TURN_DEGREES;
}

/**
 * Texto de una transformación afín: solo los parámetros distintos de la identidad.
 *
 * @param {object} params Parámetros de transformBuffer.
 * @returns {string}
 */
function describeTransform(params) {
  const percent = (factor) => Math.round(factor * HUNDREDTHS);
  const parts = [];
  if (params.rotation !== 0) {
    parts.push(`${params.rotation}°`);
  }
  if (params.flipX) {
    parts.push('reflejo horizontal');
  }
  if (params.flipY) {
    parts.push('reflejo vertical');
  }
  if (params.scaleX !== 1 || params.scaleY !== 1) {
    parts.push(params.scaleX === params.scaleY
      ? `escala ${percent(params.scaleX)} %`
      : `escala ${percent(params.scaleX)} × ${percent(params.scaleY)} %`);
  }
  if (params.shearX !== 0 || params.shearY !== 0) {
    parts.push(`sesgo ${params.shearX.toFixed(2)}, ${params.shearY.toFixed(2)}`);
  }
  return `Transformación: ${parts.join(', ')} (${INTERPOLATION_NAMES[params.interpolation].toLowerCase()})`;
}

/** El deslizador de σ trabaja en décimas de píxel. */
const SIGMA_TENTHS = 10;

/** σ de 0.5 a 3.0 px (kernels de 5×5 a 19×19); 1.0 por omisión. */
const SIGMA_RANGE_TENTHS = Object.freeze({ min: 5, max: 30, initial: 10 });

/**
 * Desenfoque gaussiano de σ variable. No tiene valor identidad, así que se
 * activa con casilla. El lado del kernel se deriva de σ (2·⌈3σ⌉ + 1).
 */
export const BLUR_SLIDER = Object.freeze({
  type: 'gaussian',
  label: 'Desenfoque gaussiano',
  param: 'sigma',
  min: SIGMA_RANGE_TENTHS.min,
  max: SIGMA_RANGE_TENTHS.max,
  initial: SIGMA_RANGE_TENTHS.initial,
  toggle: true,
  toParam: (value) => value / SIGMA_TENTHS,
  fromParam: (sigma) => Math.round(sigma * SIGMA_TENTHS),
  format: (value) => {
    const side = 2 * gaussianRadius(value / SIGMA_TENTHS) + 1;
    return `σ ${(value / SIGMA_TENTHS).toFixed(1)} · ${side}×${side}`;
  },
});

/** Filtros de convolución de aplicación directa. */
export const CONVOLUTION_FILTERS = Object.freeze([
  { type: 'kernel', params: { kernel: 'box3' }, label: 'Caja 3×3' },
  { type: 'kernel', params: { kernel: 'gaussian3' }, label: 'Gaussiano 3×3' },
  { type: 'kernel', params: { kernel: 'gaussian5' }, label: 'Gaussiano 5×5' },
  { type: 'kernel', params: { kernel: 'sharpen' }, label: 'Enfoque' },
  { type: 'kernel', params: { kernel: 'emboss' }, label: 'Relieve' },
  { type: 'kernel', params: { kernel: 'laplacian' }, label: 'Laplaciano' },
  { type: 'sobel', params: { mode: SobelMode.MAGNITUDE }, label: 'Bordes (Sobel)' },
  { type: 'sobel', params: { mode: SobelMode.DIRECTION }, label: 'Dirección del gradiente' },
]);

/** Texto que describe cada tipo de operación en la lista. */
const OPERATION_LABELS = Object.freeze({
  crop: ({ x, y, width, height }) => `Recorte ${width} × ${height} desde (${x}, ${y})`,
  perspective: () => 'Corrección de perspectiva (homografía)',
  lighting: describeLighting,
  toneCurve: describeToneCurve,
  noise: describeNoise,
  transform: describeTransform,
  kernel: ({ kernel }) => KERNELS[kernel].label,
  gaussian: ({ sigma }) => `Desenfoque gaussiano σ ${sigma.toFixed(1)}`,
  sobel: ({ mode }) => (mode === SobelMode.DIRECTION ? 'Sobel: dirección del gradiente' : 'Sobel: magnitud del gradiente'),
  brightness: ({ amount }) => `Brillo ${signed(amount)}`,
  contrast: ({ amount }) => `Contraste ${signed(amount)}`,
  saturation: ({ amount }) => `Saturación ${signed(amount)} %`,
  threshold: ({ level }) => `Umbral ${level}`,
  posterize: ({ levels }) => `Posterización ${levels} niveles`,
  grayscale: ({ standard }) => `Escala de grises (${GRAYSCALE_NAMES[standard]})`,
  sepia: () => 'Sepia',
  invert: () => 'Negativo',
});

/**
 * Crea la fila de un deslizador: etiqueta, valor visible y control de rango.
 *
 * @param {object} descriptor Elemento de COLOR_SLIDERS o TRANSFORM_SLIDERS.
 * @param {(value: number|null) => void} onChange Valor nuevo, o null si el control queda neutro o inactivo.
 * @returns {{ element: HTMLElement, reset: () => void, setValue: (value: number) => void,
 *   display: (param: number|null) => void }}
 */
function createSlider(descriptor, onChange) {
  const element = document.createElement('div');
  element.className = 'control';

  const rangeId = `control-${descriptor.type}`;
  const header = document.createElement('div');
  header.className = 'control__header';

  const label = document.createElement('label');
  label.className = 'control__label';
  label.htmlFor = rangeId;
  label.textContent = descriptor.label;

  const output = document.createElement('output');
  output.className = 'control__value';
  output.htmlFor = rangeId;

  const range = document.createElement('input');
  range.type = 'range';
  range.id = rangeId;
  range.className = 'control__range';
  range.min = String(descriptor.min);
  range.max = String(descriptor.max);
  range.step = '1';

  let toggle = null;
  if (descriptor.toggle) {
    toggle = document.createElement('input');
    toggle.type = 'checkbox';
    toggle.className = 'control__toggle';
    toggle.setAttribute('aria-label', `Activar ${descriptor.label.toLowerCase()}`);
    header.append(toggle);
  }
  header.append(label, output);
  element.append(header, range);

  const currentValue = () => Number(range.value);
  const isActive = () => (toggle ? toggle.checked : currentValue() !== descriptor.neutral);

  const refresh = () => {
    output.value = descriptor.format(currentValue());
    element.classList.toggle('is-active', isActive());
  };

  const handleInput = () => {
    // Mover un deslizador con casilla lo activa automáticamente
    if (toggle) {
      toggle.checked = true;
    }
    refresh();
    onChange(isActive() ? currentValue() : null);
  };
  range.addEventListener('input', handleInput);

  toggle?.addEventListener('change', () => {
    refresh();
    onChange(isActive() ? currentValue() : null);
  });

  const reset = () => {
    range.value = String(descriptor.initial);
    if (toggle) {
      toggle.checked = false;
    }
    refresh();
  };
  reset();

  /** Fija el valor desde código y lo notifica como si el usuario lo hubiera movido. */
  const setValue = (value) => {
    range.value = String(value);
    handleInput();
  };

  /**
   * Muestra el valor de un parámetro sin notificarlo (al restaurar un
   * estado del historial). `fromParam` convierte el parámetro al valor
   * entero del deslizador; con null el control vuelve a su estado inicial.
   */
  const display = (param) => {
    if (param === null || param === undefined) {
      reset();
      return;
    }
    range.value = String(descriptor.fromParam ? descriptor.fromParam(param) : param);
    if (toggle) {
      toggle.checked = true;
    }
    refresh();
  };

  return { element, reset, setValue, display };
}

/**
 * Crea la fila de un filtro con variante: casilla de activación y selector.
 *
 * @param {object} descriptor Descriptor con `options`, como GRAYSCALE_CONTROL.
 * @param {(value: string|null) => void} onChange Variante elegida, o null si el filtro se desactiva.
 * @returns {{ element: HTMLElement, reset: () => void, display: (value: string|null) => void }}
 */
function createVariantSelect(descriptor, onChange) {
  const element = document.createElement('div');
  element.className = 'control control--inline';

  const selectId = `control-${descriptor.type}`;
  const toggle = document.createElement('input');
  toggle.type = 'checkbox';
  toggle.className = 'control__toggle';
  toggle.setAttribute('aria-label', `Activar ${descriptor.label.toLowerCase()}`);

  const label = document.createElement('label');
  label.className = 'control__label';
  label.htmlFor = selectId;
  label.textContent = descriptor.label;

  const select = document.createElement('select');
  select.id = selectId;
  select.className = 'control__select';
  for (const option of descriptor.options) {
    select.add(new Option(option.label, option.value));
  }
  element.append(toggle, label, select);

  const notify = () => {
    element.classList.toggle('is-active', toggle.checked);
    onChange(toggle.checked ? select.value : null);
  };

  // Elegir una variante activa el filtro, igual que mover un deslizador con casilla
  select.addEventListener('change', () => {
    toggle.checked = true;
    notify();
  });
  toggle.addEventListener('change', notify);

  const reset = () => {
    select.value = descriptor.initial;
    toggle.checked = false;
    element.classList.remove('is-active');
  };
  reset();

  /** Muestra una variante activa sin notificarla; con null vuelve al estado inicial. */
  const display = (value) => {
    if (value === null || value === undefined) {
      reset();
      return;
    }
    select.value = value;
    toggle.checked = true;
    element.classList.add('is-active');
  };

  return { element, reset, display };
}

/**
 * Construye la sección de color: deslizadores, selector de escala de
 * grises y botones de filtros directos.
 *
 * @param {object} options
 * @param {HTMLElement} options.slidersContainer Contenedor de los deslizadores.
 * @param {HTMLElement} options.variantsContainer Contenedor del selector de escala de grises.
 * @param {HTMLElement} options.filtersContainer Contenedor de los botones.
 * @param {(descriptor: object, value: number|string|null) => void} options.onControlChange
 *   Se invoca con el valor nuevo de un control con estado, o con null si vuelve a ser neutro o se desactiva.
 * @param {(filter: object) => void} options.onFilter Se invoca al pulsar un filtro directo.
 * @returns {{ display: (type: string, params?: object|null) => void, resetAll: () => void }}
 *   `display` muestra los parámetros de una operación en su control sin notificar (null lo restablece).
 */
export function createColorControls({ slidersContainer, variantsContainer, filtersContainer, onControlChange, onFilter }) {
  /** Controles con estado (deslizadores y selector), por tipo de operación. */
  const controls = new Map();

  for (const descriptor of COLOR_SLIDERS) {
    const slider = createSlider(descriptor, (value) => onControlChange(descriptor, value));
    controls.set(descriptor.type, { control: slider, param: descriptor.param });
    slidersContainer.append(slider.element);
  }

  const grayscale = createVariantSelect(GRAYSCALE_CONTROL, (value) => onControlChange(GRAYSCALE_CONTROL, value));
  controls.set(GRAYSCALE_CONTROL.type, { control: grayscale, param: GRAYSCALE_CONTROL.param });
  variantsContainer.append(grayscale.element);

  createFilterButtons(filtersContainer, COLOR_FILTERS, onFilter);

  return {
    display: (type, params = null) => {
      const entry = controls.get(type);
      entry?.control.display(params ? params[entry.param] : null);
    },
    resetAll: () => controls.forEach(({ control }) => control.reset()),
  };
}

/**
 * Crea un botón por filtro de aplicación directa.
 *
 * @param {HTMLElement} container Contenedor de los botones.
 * @param {ReadonlyArray<{label: string}>} filters Filtros con su etiqueta.
 * @param {(filter: object) => void} onFilter Se invoca con el filtro pulsado.
 */
function createFilterButtons(container, filters, onFilter) {
  for (const filter of filters) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button';
    button.textContent = filter.label;
    button.addEventListener('click', () => onFilter(filter));
    container.append(button);
  }
}

/**
 * Construye la sección de convolución: desenfoque gaussiano de σ
 * variable y botones de kernels y detección de bordes.
 *
 * @param {object} options
 * @param {HTMLElement} options.slidersContainer Contenedor del deslizador de σ.
 * @param {HTMLElement} options.filtersContainer Contenedor de los botones.
 * @param {(descriptor: object, value: number|null) => void} options.onControlChange
 *   Se invoca con el valor del deslizador, o null si se desactiva.
 * @param {(filter: object) => void} options.onFilter Se invoca al pulsar un filtro.
 * @returns {{ display: (type: string, params?: object|null) => void, resetAll: () => void }}
 */
export function createConvolutionControls({ slidersContainer, filtersContainer, onControlChange, onFilter }) {
  const blur = createSlider(BLUR_SLIDER, (value) => onControlChange(BLUR_SLIDER, value));
  slidersContainer.append(blur.element);
  createFilterButtons(filtersContainer, CONVOLUTION_FILTERS, onFilter);
  return {
    display: (type, params = null) => {
      if (type === BLUR_SLIDER.type) {
        blur.display(params ? params[BLUR_SLIDER.param] : null);
      }
    },
    resetAll: () => blur.reset(),
  };
}

/**
 * Crea una casilla con etiqueta.
 *
 * @param {string} text Texto de la etiqueta.
 * @returns {{ element: HTMLLabelElement, checkbox: HTMLInputElement }}
 */
function createCheckbox(text) {
  const element = document.createElement('label');
  element.className = 'checkbox';
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.className = 'control__toggle';
  element.append(checkbox, text);
  return { element, checkbox };
}

/**
 * Construye la sección de transformaciones: rotación con giros rápidos de
 * 90°, reflexiones, escala y sesgado por eje, y método de interpolación.
 * Todos los controles describen una sola transformación afín; cada cambio
 * notifica el conjunto completo de parámetros.
 *
 * @param {object} options
 * @param {HTMLElement} options.container Contenedor de los controles.
 * @param {(params: object) => void} options.onChange Recibe los parámetros de transformBuffer:
 *   rotación en grados, escalas y sesgados como factores, reflexiones e interpolación.
 * @returns {{ reset: () => void, display: (params: object|null) => void }}
 */
export function createTransformControls({ container, onChange }) {
  const values = {};
  const flips = { flipX: false, flipY: false };

  const select = document.createElement('select');
  select.id = 'control-interpolation';
  select.className = 'control__select';
  for (const method of [Interpolation.BILINEAR, Interpolation.NEAREST]) {
    select.add(new Option(INTERPOLATION_NAMES[method], method));
  }

  const notify = () => onChange({
    rotation: values.rotation,
    scaleX: values.scaleX / HUNDREDTHS,
    scaleY: values.scaleY / HUNDREDTHS,
    shearX: values.shearX / HUNDREDTHS,
    shearY: values.shearY / HUNDREDTHS,
    flipX: flips.flipX,
    flipY: flips.flipY,
    interpolation: select.value,
  });

  const sliders = new Map();
  for (const descriptor of TRANSFORM_SLIDERS) {
    values[descriptor.type] = descriptor.initial;
    const slider = createSlider(descriptor, (value) => {
      values[descriptor.type] = value ?? descriptor.neutral;
      notify();
    });
    sliders.set(descriptor.type, slider);
  }

  // Giros rápidos de ±90° sobre el valor actual de la rotación
  const turns = document.createElement('div');
  turns.className = 'button-grid';
  for (const [text, direction] of [['↺ 90°', -1], ['↻ 90°', 1]]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button';
    button.textContent = text;
    button.addEventListener('click', () => {
      sliders.get('rotation').setValue(wrapDegrees(values.rotation + direction * QUARTER_TURN_DEGREES));
    });
    turns.append(button);
  }

  const flipRow = document.createElement('div');
  flipRow.className = 'checkbox-row';
  const flipControls = [['flipX', 'Reflejar horizontal'], ['flipY', 'Reflejar vertical']].map(([key, text]) => {
    const { element, checkbox } = createCheckbox(text);
    checkbox.addEventListener('change', () => {
      flips[key] = checkbox.checked;
      notify();
    });
    flipRow.append(element);
    return checkbox;
  });

  const interpolationRow = document.createElement('div');
  interpolationRow.className = 'control control--inline';
  const interpolationLabel = document.createElement('label');
  interpolationLabel.className = 'control__label';
  interpolationLabel.htmlFor = select.id;
  interpolationLabel.textContent = 'Interpolación';
  interpolationRow.append(interpolationLabel, select);
  select.addEventListener('change', notify);

  container.append(
    sliders.get('rotation').element,
    turns,
    flipRow,
    sliders.get('scaleX').element,
    sliders.get('scaleY').element,
    sliders.get('shearX').element,
    sliders.get('shearY').element,
    interpolationRow,
  );

  const reset = () => {
    for (const descriptor of TRANSFORM_SLIDERS) {
      values[descriptor.type] = descriptor.initial;
      sliders.get(descriptor.type).reset();
    }
    flips.flipX = false;
    flips.flipY = false;
    flipControls.forEach((checkbox) => { checkbox.checked = false; });
    select.value = Interpolation.BILINEAR;
  };

  /** Muestra los parámetros de una transformación sin notificar; null la restablece. */
  const display = (params) => {
    reset();
    if (!params) {
      return;
    }
    values.rotation = params.rotation;
    values.scaleX = Math.round(params.scaleX * HUNDREDTHS);
    values.scaleY = Math.round(params.scaleY * HUNDREDTHS);
    values.shearX = Math.round(params.shearX * HUNDREDTHS);
    values.shearY = Math.round(params.shearY * HUNDREDTHS);
    for (const descriptor of TRANSFORM_SLIDERS) {
      sliders.get(descriptor.type).display(values[descriptor.type]);
    }
    flips.flipX = params.flipX;
    flips.flipY = params.flipY;
    flipControls[0].checked = params.flipX;
    flipControls[1].checked = params.flipY;
    select.value = params.interpolation;
  };

  return { reset, display };
}

/** Nombres de las curvas y de los métodos para la interfaz. */
const CURVE_NAMES = Object.freeze({ master: 'maestra', red: 'R', green: 'G', blue: 'B' });
const CURVE_METHOD_NAMES = Object.freeze({
  [CurveMethod.CATMULL_ROM]: 'Catmull-Rom',
  [CurveMethod.BEZIER]: 'Bézier',
});

/**
 * Texto de una operación de curva de tono: el método y las curvas que no
 * son la identidad.
 *
 * @param {object} params Parámetros de applyToneCurve.
 * @returns {string}
 */
function describeToneCurve(params) {
  const edited = Object.keys(CURVE_NAMES).filter((channel) => !isIdentityCurve(params[channel]));
  return `Curva de tono (${CURVE_METHOD_NAMES[params.method]}): ${edited.map((c) => CURVE_NAMES[c]).join(', ')}`;
}

/**
 * Construye la sección de la curva de tono: selector de canal, editor,
 * método de interpolación y botón para restablecer.
 *
 * @param {object} options
 * @param {HTMLCanvasElement} options.canvas Lienzo del editor.
 * @param {HTMLElement} options.channels Contenedor de los botones de canal (con data-channel).
 * @param {HTMLSelectElement} options.method Selector del método.
 * @param {HTMLButtonElement} options.resetButton Botón que devuelve las curvas a la identidad.
 * @param {(params: object, dragging: boolean) => void} options.onChange Curvas nuevas y si se está arrastrando.
 * @returns {{ reset: () => void, display: (params: object|null) => void }}
 */
export function createCurveControls({ canvas, channels, method, resetButton, onChange }) {
  const editor = new CurveEditor(canvas, onChange);
  const selectChannel = (channel) => {
    for (const button of channels.querySelectorAll('[data-channel]')) {
      const selected = button.dataset.channel === channel;
      button.classList.toggle('is-selected', selected);
      button.setAttribute('aria-pressed', String(selected));
    }
    editor.setChannel(channel);
  };

  channels.addEventListener('click', (event) => {
    const button = event.target.closest('[data-channel]');
    if (button) {
      selectChannel(button.dataset.channel);
    }
  });
  method.addEventListener('change', () => editor.setMethod(method.value));
  resetButton.addEventListener('click', () => {
    editor.resetCurves();
    onChange(editor.params, false);
  });

  const reset = () => {
    method.value = CurveMethod.CATMULL_ROM;
    editor.method = CurveMethod.CATMULL_ROM;
    selectChannel('master');
    editor.resetCurves();
  };

  /** Muestra las curvas de una operación sin notificar; null las restablece. */
  const display = (params) => {
    if (!params) {
      reset();
      return;
    }
    method.value = params.method;
    editor.method = params.method;
    for (const channel of Object.keys(CURVE_NAMES)) {
      editor.curves[channel] = params[channel].map(([x, y]) => [x, y]);
    }
    editor.redraw();
  };

  return { reset, display };
}

/** Nombres de los modos de mezcla del ruido. */
const NOISE_BLEND_NAMES = Object.freeze({
  [NoiseBlend.OVERLAY]: 'Superposición',
  [NoiseBlend.MULTIPLY]: 'Multiplicar',
  [NoiseBlend.SCREEN]: 'Pantalla',
});

/** Dimensión fractal de la superficie: D = 3 − H. */
const SURFACE_DIMENSION = 3;

/** Deslizadores del ruido fractal, en centésimas. */
export const NOISE_SLIDERS = Object.freeze([
  {
    type: 'hurst', label: 'Rugosidad H', min: 0, max: 100, initial: Math.round(DEFAULT_NOISE.hurst * HUNDREDTHS),
    toParam: (value) => value / HUNDREDTHS,
    fromParam: (hurst) => Math.round(hurst * HUNDREDTHS),
    format: (value) => `H ${(value / HUNDREDTHS).toFixed(2)} · D = ${(SURFACE_DIMENSION - value / HUNDREDTHS).toFixed(2)}`,
  },
  {
    type: 'intensity', label: 'Intensidad', min: 0, max: 100, initial: Math.round(DEFAULT_NOISE.intensity * HUNDREDTHS),
    toParam: (value) => value / HUNDREDTHS, fromParam: (intensity) => Math.round(intensity * HUNDREDTHS),
    format: (value) => `${value} %`,
  },
]);

/**
 * Texto de una operación de ruido fractal para la lista.
 *
 * @param {object} params Parámetros de applyNoise().
 * @returns {string}
 */
function describeNoise(params) {
  return `Ruido fractal: H ${params.hurst.toFixed(2)} (D = ${(SURFACE_DIMENSION - params.hurst).toFixed(2)}), ` +
    `${NOISE_BLEND_NAMES[params.mode].toLowerCase()} ${Math.round(params.intensity * HUNDREDTHS)} %`;
}

/**
 * Construye la sección de ruido fractal: casilla de activación, modo de
 * mezcla, rugosidad (exponente de Hurst) e intensidad, y un botón que
 * genera una semilla nueva.
 *
 * @param {object} options
 * @param {HTMLElement} options.container Contenedor de los controles.
 * @param {(params: object|null) => void} options.onChange Parámetros del ruido, o null si se desactiva.
 * @returns {{ reset: () => void, display: (params: object|null) => void }}
 */
export function createNoiseControls({ container, onChange }) {
  const values = {};
  let seed = DEFAULT_NOISE.seed;
  const { element: toggleRow, checkbox: toggle } = createCheckbox('Activar');
  const select = document.createElement('select');
  select.id = 'control-noise-mode';
  select.className = 'control__select';
  select.setAttribute('aria-label', 'Modo de mezcla del ruido');
  for (const [mode, name] of Object.entries(NOISE_BLEND_NAMES)) {
    select.add(new Option(name, mode));
  }
  const header = document.createElement('div');
  header.className = 'control control--inline';
  toggleRow.classList.add('control__label');
  header.append(toggleRow, select);

  const notify = () => {
    if (!toggle.checked) {
      onChange(null);
      return;
    }
    const params = { mode: select.value, seed };
    for (const descriptor of NOISE_SLIDERS) {
      params[descriptor.type] = descriptor.toParam(values[descriptor.type]);
    }
    onChange(params);
  };
  const activate = () => {
    toggle.checked = true;
    notify();
  };

  const sliders = NOISE_SLIDERS.map((descriptor) => {
    values[descriptor.type] = descriptor.initial;
    return createSlider(descriptor, (value) => {
      values[descriptor.type] = value;
      activate();
    });
  });

  const reseed = document.createElement('button');
  reseed.type = 'button';
  reseed.className = 'button';
  reseed.id = 'noise-seed';
  reseed.textContent = 'Nueva semilla';
  reseed.addEventListener('click', () => {
    // Semilla entera de 32 bits; la única fuente de azar no reproducible del ruido
    seed = Math.floor(Math.random() * 2 ** 32);
    activate();
  });

  toggle.addEventListener('change', notify);
  select.addEventListener('change', activate);
  container.append(header, ...sliders.map((slider) => slider.element), reseed);

  const reset = () => {
    toggle.checked = false;
    select.value = DEFAULT_NOISE.mode;
    seed = DEFAULT_NOISE.seed;
    NOISE_SLIDERS.forEach((descriptor, index) => {
      values[descriptor.type] = descriptor.initial;
      sliders[index].reset();
    });
  };

  /** Muestra los parámetros de una operación de ruido sin notificar; null la restablece. */
  const display = (params) => {
    if (!params) {
      reset();
      return;
    }
    toggle.checked = true;
    select.value = params.mode;
    seed = params.seed;
    NOISE_SLIDERS.forEach((descriptor, index) => {
      values[descriptor.type] = descriptor.fromParam(params[descriptor.type]);
      sliders[index].display(params[descriptor.type]);
    });
  };

  return { reset, display };
}

/** Nombres de los modelos de sombreado para la interfaz. */
const SHADING_NAMES = Object.freeze({
  [ShadingModel.BLINN_PHONG]: 'Blinn-Phong',
  [ShadingModel.PHONG]: 'Phong',
  [ShadingModel.NORMALS]: 'Mapa de normales',
});

/** Los deslizadores de fuerza del relieve trabajan en décimas. */
const STRENGTH_TENTHS = 10;

/**
 * Deslizadores de la iluminación. `param` es el nombre del parámetro de
 * shade() y `toParam` convierte el valor entero del deslizador.
 */
export const LIGHTING_SLIDERS = Object.freeze([
  {
    type: 'strength', label: 'Relieve', min: 0, max: 100, initial: Math.round(DEFAULT_LIGHTING.strength * STRENGTH_TENTHS),
    toParam: (value) => value / STRENGTH_TENTHS, fromParam: (strength) => Math.round(strength * STRENGTH_TENTHS),
    format: (value) => (value / STRENGTH_TENTHS).toFixed(1),
  },
  {
    type: 'lightZ', label: 'Altura de la luz', min: 5, max: 200, initial: Math.round(DEFAULT_LIGHTING.lightZ * HUNDREDTHS),
    toParam: (value) => value / HUNDREDTHS, fromParam: (param) => Math.round(param * HUNDREDTHS),
    format: (value) => (value / HUNDREDTHS).toFixed(2),
  },
  {
    type: 'ambient', label: 'Ambiental ka', min: 0, max: 100, initial: Math.round(DEFAULT_LIGHTING.ambient * HUNDREDTHS),
    toParam: (value) => value / HUNDREDTHS, fromParam: (param) => Math.round(param * HUNDREDTHS),
    format: (value) => (value / HUNDREDTHS).toFixed(2),
  },
  {
    type: 'diffuse', label: 'Difusa kd', min: 0, max: 200, initial: Math.round(DEFAULT_LIGHTING.diffuse * HUNDREDTHS),
    toParam: (value) => value / HUNDREDTHS, fromParam: (param) => Math.round(param * HUNDREDTHS),
    format: (value) => (value / HUNDREDTHS).toFixed(2),
  },
  {
    type: 'specular', label: 'Especular ks', min: 0, max: 200, initial: Math.round(DEFAULT_LIGHTING.specular * HUNDREDTHS),
    toParam: (value) => value / HUNDREDTHS, fromParam: (param) => Math.round(param * HUNDREDTHS),
    format: (value) => (value / HUNDREDTHS).toFixed(2),
  },
  {
    type: 'shininess', label: 'Brillo n', min: 1, max: 128, initial: DEFAULT_LIGHTING.shininess,
    toParam: (value) => value, fromParam: (shininess) => shininess, format: String,
  },
]);

/**
 * Texto de una operación de iluminación para la lista.
 *
 * @param {object} params Parámetros de shade().
 * @returns {string}
 */
function describeLighting(params) {
  if (params.model === ShadingModel.NORMALS) {
    return `Iluminación: mapa de normales (relieve ${params.strength.toFixed(1)})`;
  }
  return `Iluminación ${SHADING_NAMES[params.model]}: ka ${params.ambient.toFixed(2)}, ` +
    `kd ${params.diffuse.toFixed(2)}, ks ${params.specular.toFixed(2)}, n ${params.shininess}`;
}

/**
 * Construye la sección de iluminación: casilla de activación, modelo de
 * sombreado y deslizadores del relieve, la altura de la luz y los
 * coeficientes del modelo. La posición de la luz no está aquí: se mueve
 * arrastrando sobre la imagen (LightTool).
 *
 * @param {object} options
 * @param {HTMLElement} options.container Contenedor de los controles.
 * @param {(params: object|null) => void} options.onChange Parámetros del modelo, o null si se desactiva.
 * @returns {{ reset: () => void, display: (params: object|null) => void }}
 */
export function createLightingControls({ container, onChange }) {
  const values = {};
  const { element: toggleRow, checkbox: toggle } = createCheckbox('Activar');
  const select = document.createElement('select');
  select.id = 'control-shading';
  select.className = 'control__select';
  select.setAttribute('aria-label', 'Modelo de sombreado');
  for (const [model, name] of Object.entries(SHADING_NAMES)) {
    select.add(new Option(name, model));
  }
  const header = document.createElement('div');
  header.className = 'control control--inline';
  toggleRow.classList.add('control__label');
  header.append(toggleRow, select);

  const notify = () => {
    if (!toggle.checked) {
      onChange(null);
      return;
    }
    const params = { model: select.value };
    for (const descriptor of LIGHTING_SLIDERS) {
      params[descriptor.type] = descriptor.toParam(values[descriptor.type]);
    }
    onChange(params);
  };

  const sliders = LIGHTING_SLIDERS.map((descriptor) => {
    values[descriptor.type] = descriptor.initial;
    return createSlider(descriptor, (value) => {
      values[descriptor.type] = value;
      // Mover un deslizador activa la iluminación, como con el umbral
      toggle.checked = true;
      notify();
    });
  });

  toggle.addEventListener('change', notify);
  select.addEventListener('change', () => {
    toggle.checked = true;
    notify();
  });
  container.append(header, ...sliders.map((slider) => slider.element));

  const reset = () => {
    toggle.checked = false;
    select.value = DEFAULT_LIGHTING.model;
    LIGHTING_SLIDERS.forEach((descriptor, index) => {
      values[descriptor.type] = descriptor.initial;
      sliders[index].reset();
    });
  };

  /** Muestra los parámetros de una iluminación sin notificar; null la restablece. */
  const display = (params) => {
    if (!params) {
      reset();
      return;
    }
    toggle.checked = true;
    select.value = params.model;
    LIGHTING_SLIDERS.forEach((descriptor, index) => {
      values[descriptor.type] = descriptor.fromParam(params[descriptor.type]);
      sliders[index].display(params[descriptor.type]);
    });
  };

  return { reset, display };
}

/** Densidad de partículas en porcentaje de la tasa de emisión del preajuste. */
const DENSITY_SLIDER = Object.freeze({
  type: 'density',
  label: 'Densidad',
  min: 10,
  max: 300,
  initial: 100,
  format: (value) => `${value} %`,
});

/** Calidad de compresión JPG en porcentaje. */
const QUALITY_SLIDER = Object.freeze({
  type: 'quality',
  label: 'Calidad JPG',
  min: 10,
  max: 100,
  initial: 92,
  format: (value) => `${value} %`,
});

/**
 * Construye la sección de partículas: selector de efecto, densidad y una
 * línea con las estadísticas de la animación.
 *
 * @param {object} options
 * @param {HTMLSelectElement} options.select Selector de efecto.
 * @param {HTMLElement} options.slidersContainer Contenedor del deslizador de densidad.
 * @param {(presetKey: string|null) => void} options.onPresetChange Efecto elegido, o null para ninguno.
 * @param {(density: number) => void} options.onDensityChange Multiplicador de la tasa de emisión.
 */
export function createParticleControls({ select, slidersContainer, onPresetChange, onDensityChange }) {
  select.add(new Option('Ninguno', ''));
  for (const [key, preset] of Object.entries(PRESETS)) {
    select.add(new Option(preset.label, key));
  }
  select.addEventListener('change', () => onPresetChange(select.value || null));

  const density = createSlider(DENSITY_SLIDER, (value) => onDensityChange(value / HUNDREDTHS));
  slidersContainer.append(density.element);
}

/**
 * Construye los controles de exportación: formato, calidad (solo para
 * JPG), inclusión de partículas y botón de descarga.
 *
 * @param {object} options
 * @param {HTMLSelectElement} options.format Selector de formato (valores 'PNG' o 'JPEG').
 * @param {HTMLElement} options.qualityContainer Contenedor del deslizador de calidad.
 * @param {HTMLInputElement} options.includeParticles Casilla para incluir partículas.
 * @param {HTMLButtonElement} options.button Botón de descarga.
 * @param {(settings: {format: string, quality: number, includeParticles: boolean}) => void} options.onExport
 */
export function createExportControls({ format, qualityContainer, includeParticles, button, onExport }) {
  let quality = QUALITY_SLIDER.initial;
  const slider = createSlider(QUALITY_SLIDER, (value) => {
    quality = value;
  });
  qualityContainer.append(slider.element);
  const syncQuality = () => {
    qualityContainer.hidden = format.value !== 'JPEG';
  };
  format.addEventListener('change', syncQuality);
  syncQuality();

  button.addEventListener('click', () => onExport({
    format: format.value,
    quality: quality / HUNDREDTHS,
    includeParticles: includeParticles.checked,
  }));
}

/**
 * Texto legible de una operación del pipeline.
 *
 * @param {{type: string, params: object}} operation
 * @returns {string}
 */
export function describeOperation(operation) {
  const describe = OPERATION_LABELS[operation.type];
  return describe ? describe(operation.params) : operation.type;
}

/**
 * Dibuja la lista de operaciones en el orden en que se aplican, cada una
 * con un botón para quitarla.
 *
 * @param {HTMLOListElement} list Lista de destino.
 * @param {Array<{id: number, type: string, params: object}>} operations Operaciones ordenadas.
 * @param {(id: number) => void} onRemove Se invoca con el id de la operación a quitar.
 */
export function renderOperationList(list, operations, onRemove) {
  const items = operations.map((operation) => {
    const item = document.createElement('li');
    item.className = 'operation';

    const name = document.createElement('span');
    name.className = 'operation__name';
    name.textContent = describeOperation(operation);

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'operation__remove';
    remove.textContent = '✕';
    remove.setAttribute('aria-label', `Quitar ${name.textContent}`);
    remove.addEventListener('click', () => onRemove(operation.id));

    item.append(name, remove);
    return item;
  });
  list.replaceChildren(...items);
}
