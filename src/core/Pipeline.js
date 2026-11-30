/**
 * Pipeline no destructivo de operaciones.
 *
 * Estado: la imagen original (`source`, nunca se modifica) y una lista de
 * operaciones con sus parámetros. El resultado se recalcula siempre desde
 * `source`, nunca desde el resultado anterior, lo que evita acumular error
 * de cuantización y permite modificar o quitar cualquier operación.
 *
 * Orden fijo de aplicación (CLAUDE.md, sección 3.2): primero el recorte,
 * después la corrección de perspectiva, la transformación afín y al final
 * las operaciones de píxel (color, iluminación, curvas, ruido y
 * convolución). Así, las coordenadas del recorte se refieren siempre al
 * espacio de la imagen original, y las de la perspectiva al de la imagen
 * recortada. Dentro de cada etapa se respeta el orden en que el
 * usuario agregó las operaciones.
 */

/** Etapas del pipeline. */
export const OperationStage = Object.freeze({
  /** Recorte rectangular, en coordenadas de la imagen original. */
  CROP: 'crop',
  /** Corrección de perspectiva, con esquinas relativas a la imagen recortada. */
  PERSPECTIVE: 'perspective',
  /** Rotación, reflexión, escalado y sesgado: cambian la posición de los píxeles. */
  GEOMETRY: 'geometry',
  /** Color, iluminación, curvas, ruido y convolución: cambian el valor de los píxeles. */
  PIXEL: 'pixel',
});

/** Rango de cada etapa en el orden de aplicación. */
const STAGE_RANK = Object.freeze({
  [OperationStage.CROP]: 0,
  [OperationStage.PERSPECTIVE]: 1,
  [OperationStage.GEOMETRY]: 2,
  [OperationStage.PIXEL]: 3,
});

/**
 * @typedef {object} Operation
 * @property {number} id Identificador único dentro del pipeline.
 * @property {string} type Tipo de operación, p. ej. 'brightness'.
 * @property {object} params Parámetros que recibe `fn`.
 * @property {(buffer: import('./ImageBuffer.js').ImageBuffer, params: object, context: ApplyContext) =>
 *   import('./ImageBuffer.js').ImageBuffer} fn Función pura: recibe un buffer y devuelve uno nuevo.
 */

/**
 * @typedef {object} ApplyContext
 * @property {number} scale Escala de la imagen procesada respecto a la
 *   original: 1 a resolución completa, 1/f en la previsualización reducida.
 *   Las operaciones con coordenadas absolutas (el recorte) la usan para
 *   convertir sus parámetros.
 * @property {string} stage Etapa, uno de OperationStage.
 */

export class Pipeline {
  constructor() {
    /** @type {import('./ImageBuffer.js').ImageBuffer|null} */
    this.source = null;
    /** @type {Operation[]} Operaciones en orden de inserción. */
    this.operations = [];
    this.nextId = 1;
    /** Resultados intermedios de la última aplicación memorizada, o null. */
    this.memo = null;
  }

  /**
   * Fija la imagen original y vacía la lista de operaciones: las
   * operaciones de una imagen anterior (en particular las coordenadas de
   * un recorte) no tienen sentido sobre otra imagen.
   *
   * @param {import('./ImageBuffer.js').ImageBuffer} buffer Imagen original.
   */
  setSource(buffer) {
    this.source = buffer;
    this.clear();
  }

  /**
   * Agrega una operación al final de su etapa.
   *
   * @param {Omit<Operation, 'id'>} operation Operación sin identificador.
   * @returns {number} Identificador asignado.
   */
  addOperation({ type, params, fn, stage }) {
    if (!(stage in STAGE_RANK)) {
      throw new RangeError(`Etapa desconocida: ${stage}`);
    }
    const id = this.nextId++;
    this.operations.push({ id, type, params: { ...params }, fn, stage });
    return id;
  }

  /**
   * Quita una operación de la lista.
   *
   * @param {number} id Identificador de la operación.
   * @returns {boolean} true si existía y se quitó.
   */
  removeOperation(id) {
    const index = this.operations.findIndex((operation) => operation.id === id);
    if (index === -1) {
      return false;
    }
    this.operations.splice(index, 1);
    return true;
  }

  /**
   * Modifica parámetros de una operación existente sin cambiar su
   * posición en la lista. Los parámetros no mencionados se conservan.
   *
   * @param {number} id Identificador de la operación.
   * @param {object} params Parámetros nuevos.
   * @returns {boolean} true si la operación existía.
   */
  updateOperation(id, params) {
    const operation = this.operations.find((candidate) => candidate.id === id);
    if (!operation) {
      return false;
    }
    operation.params = { ...operation.params, ...params };
    return true;
  }

  /**
   * Copia de la lista de operaciones sin sus funciones, apta para
   * serializarse (historial de deshacer y rehacer).
   *
   * @returns {Array<{id: number, type: string, params: object, stage: string}>}
   */
  snapshot() {
    return this.operations.map(({ id, type, params, stage }) => ({ id, type, params: structuredClone(params), stage }));
  }

  /**
   * Sustituye la lista de operaciones por la de un estado guardado,
   * conservando sus identificadores. `resolve` devuelve la función de cada
   * tipo, que no se guarda en el estado.
   *
   * @param {Array<{id: number, type: string, params: object, stage: string}>} operations
   * @param {(type: string) => Function} resolve Función de cada tipo de operación.
   */
  restore(operations, resolve) {
    this.operations = operations.map(({ id, type, params, stage }) => ({
      id, type, params: structuredClone(params), fn: resolve(type), stage,
    }));
    this.nextId = Math.max(this.nextId, ...operations.map(({ id }) => id + 1));
  }

  /** Quita todas las operaciones; la imagen original se conserva. */
  clear() {
    this.operations = [];
  }

  /**
   * Operaciones en el orden en que se aplican: ordenadas por etapa y,
   * dentro de cada etapa, por orden de inserción (el ordenamiento de
   * Array.prototype.sort es estable desde ES2019).
   *
   * @returns {Operation[]} Copia ordenada de la lista.
   */
  orderedOperations() {
    return [...this.operations].sort((a, b) => STAGE_RANK[a.stage] - STAGE_RANK[b.stage]);
  }

  /**
   * Recalcula el resultado desde la imagen original:
   *
   *   resultado = fₙ(… f₂(f₁(copia(source))) …)
   *
   * Se parte de una copia para que la imagen original quede protegida
   * aunque una operación modificara su entrada por error.
   *
   * Se pueden omitir etapas completas: la herramienta de recorte muestra
   * la imagen sin recorte ni transformación, para que la selección se haga
   * en el espacio de la imagen original.
   *
   * También se puede aplicar sobre otra fuente, como la copia reducida de
   * la previsualización, indicando su escala respecto a la original.
   *
   * Memorización del prefijo (`memoize`): se guardan los resultados
   * intermedios de cada operación junto con una clave de su id y sus
   * parámetros. En la siguiente aplicación con la misma fuente y contexto,
   * mientras las operaciones coincidan con las guardadas se reutiliza su
   * resultado, y solo se recalcula desde la primera que cambió. Al mover un
   * deslizador de la última operación, las anteriores no se repiten. Es
   * válido porque las operaciones son funciones puras; se usa solo con
   * imágenes pequeñas o vistas previas, para acotar la memoria retenida.
   *
   * @param {object} [options]
   * @param {string[]} [options.excludeStages=[]] Etapas que no se aplican.
   * @param {import('./ImageBuffer.js').ImageBuffer} [options.source] Fuente alternativa.
   * @param {number} [options.scale=1] Escala de esa fuente respecto a la original.
   * @param {boolean} [options.memoize=false] Reutilizar el prefijo que no cambió.
   * @returns {import('./ImageBuffer.js').ImageBuffer} Buffer resultante.
   */
  apply({ excludeStages = [], source = this.source, scale = 1, memoize = false } = {}) {
    if (!source) {
      throw new Error('El pipeline no tiene imagen de origen.');
    }
    const context = { scale };
    const contextKey = `${scale}|${excludeStages.join(',')}`;
    const valid = memoize && this.memo?.source === source && this.memo.contextKey === contextKey;
    const previous = valid ? this.memo.steps : [];
    const steps = [];
    // La copia inicial también se reutiliza: así la entrada de la primera
    // operación es el mismo buffer entre aplicaciones y sus cachés (como el
    // mapa de normales de la iluminación) siguen siendo válidas.
    const initial = valid ? this.memo.initial : source.clone();
    let result = initial;
    let reusing = true;
    for (const operation of this.orderedOperations()) {
      if (excludeStages.includes(operation.stage)) {
        continue;
      }
      const key = `${operation.id}:${JSON.stringify(operation.params)}`;
      const cached = reusing ? previous[steps.length] : undefined;
      if (cached && cached.key === key) {
        result = cached.result;
      } else {
        reusing = false;
        result = operation.fn(result, operation.params, context);
      }
      steps.push({ key, result });
    }
    this.memo = memoize ? { source, contextKey, initial, steps } : null;
    return result;
  }
}
