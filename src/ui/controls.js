/**
 * Panel de controles: construye los deslizadores, el selector de escala de
 * grises y los botones de filtros, y dibuja la lista de operaciones aplicadas. Este módulo solo traduce
 * eventos de la interfaz en llamadas a callbacks; no conoce el pipeline.
 */
import { ADJUSTMENT_RANGE, POSTERIZE_RANGE, SATURATION_RANGE } from '../filters/color.js';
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

/** Texto que describe cada tipo de operación en la lista. */
const OPERATION_LABELS = Object.freeze({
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
 * @param {object} descriptor Elemento de COLOR_SLIDERS.
 * @param {(value: number|null) => void} onChange Valor nuevo, o null si el filtro se desactiva.
 * @returns {{ element: HTMLElement, reset: () => void }}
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

  range.addEventListener('input', () => {
    // Mover un deslizador con casilla lo activa automáticamente
    if (toggle) {
      toggle.checked = true;
    }
    refresh();
    onChange(isActive() ? currentValue() : null);
  });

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

  return { element, reset };
}

/**
 * Crea la fila de un filtro con variante: casilla de activación y selector.
 *
 * @param {object} descriptor Descriptor con `options`, como GRAYSCALE_CONTROL.
 * @param {(value: string|null) => void} onChange Variante elegida, o null si el filtro se desactiva.
 * @returns {{ element: HTMLElement, reset: () => void }}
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

  return { element, reset };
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
 * @returns {{ resetControl: (type: string) => void, resetAll: () => void }}
 */
export function createColorControls({ slidersContainer, variantsContainer, filtersContainer, onControlChange, onFilter }) {
  /** Controles con estado (deslizadores y selector), por tipo de operación. */
  const controls = new Map();

  for (const descriptor of COLOR_SLIDERS) {
    const slider = createSlider(descriptor, (value) => onControlChange(descriptor, value));
    controls.set(descriptor.type, slider);
    slidersContainer.append(slider.element);
  }

  const grayscale = createVariantSelect(GRAYSCALE_CONTROL, (value) => onControlChange(GRAYSCALE_CONTROL, value));
  controls.set(GRAYSCALE_CONTROL.type, grayscale);
  variantsContainer.append(grayscale.element);

  for (const filter of COLOR_FILTERS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button';
    button.textContent = filter.label;
    button.addEventListener('click', () => onFilter(filter));
    filtersContainer.append(button);
  }

  return {
    resetControl: (type) => controls.get(type)?.reset(),
    resetAll: () => controls.forEach((control) => control.reset()),
  };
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
