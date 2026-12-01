/**
 * Historial de deshacer y rehacer.
 *
 * Guarda estados de la lista de operaciones del pipeline, nunca imágenes:
 * gracias al pipeline no destructivo, el estado completo de la edición es
 * esa lista, y la imagen se recalcula desde el original. Cada estado se
 * guarda serializado como texto JSON: es inmutable (no lo altera editar el
 * pipeline después), ocupa unos cientos de bytes frente a los megabytes de
 * una imagen, y dos estados se comparan con una sola igualdad de cadenas.
 *
 * Estructura: un arreglo de estados y un índice al estado actual. Los
 * estados a la izquierda del índice se pueden deshacer; los de la derecha,
 * rehacer. Registrar un estado nuevo descarta los que se podían rehacer.
 */

/** Límite de estados por omisión que fija la especificación. */
export const DEFAULT_HISTORY_LIMIT = 30;

export class History {
  /**
   * @param {number} [limit] Máximo de estados guardados; al excederlo se descarta el más antiguo.
   */
  constructor(limit = DEFAULT_HISTORY_LIMIT) {
    this.limit = limit;
    /** @type {string[]} */
    this.states = [];
    this.index = -1;
  }

  /**
   * Reinicia el historial con un único estado, sin nada que deshacer.
   *
   * @param {string} state Estado inicial serializado.
   */
  reset(state) {
    this.states = [state];
    this.index = 0;
  }

  /**
   * Registra un estado nuevo después del actual. Si es igual al actual no
   * hace nada; si no, descarta los estados que se podían rehacer y, si se
   * excede el límite, el más antiguo.
   *
   * @param {string} state Estado serializado.
   * @returns {boolean} true si se registró.
   */
  push(state) {
    if (state === this.states[this.index]) {
      return false;
    }
    this.states.splice(this.index + 1);
    this.states.push(state);
    if (this.states.length > this.limit) {
      this.states.shift();
    }
    this.index = this.states.length - 1;
    return true;
  }

  /** @returns {boolean} true si hay un estado anterior. */
  get canUndo() {
    return this.index > 0;
  }

  /** @returns {boolean} true si hay un estado posterior. */
  get canRedo() {
    return this.index < this.states.length - 1;
  }

  /**
   * Retrocede un estado.
   *
   * @returns {string|null} El estado al que se volvió, o null si no había anterior.
   */
  undo() {
    if (!this.canUndo) {
      return null;
    }
    this.index--;
    return this.states[this.index];
  }

  /**
   * Avanza un estado.
   *
   * @returns {string|null} El estado al que se avanzó, o null si no había posterior.
   */
  redo() {
    if (!this.canRedo) {
      return null;
    }
    this.index++;
    return this.states[this.index];
  }
}
