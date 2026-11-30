/**
 * Editor de la curva de tono: rejilla con la diagonal identidad, la curva
 * de cada canal y sus puntos de control. Clic agrega un punto, arrastrar
 * lo mueve y doble clic lo quita; los extremos (0, 0) y (255, 255) son
 * fijos. Todo se dibuja con primitivas propias sobre una RasterSurface.
 *
 * Coordenadas: la ventana es el cuadrado de niveles [0, 255]² con el eje
 * y hacia arriba; el puerto de vista es el área de la gráfica en el canvas,
 * con el eje y hacia abajo. La transformación ventana-puerto de vista lleva
 * por tanto una reflexión en y:
 *
 *   M = T(izquierda, abajo) · S(ancho / 255, −alto / 255)
 *
 * y su inversa convierte la posición del puntero en niveles.
 */
import { CURVE_CHANNELS, CurveMethod, IDENTITY_CURVE, sampleCurve } from '../curves/toneCurve.js';
import { applyToPoint, compose, invert, scale, translate } from '../transforms/matrix.js';
import { CHANNEL_MAX, clamp } from '../utils/clamp.js';
import { RasterSurface } from './rasterSurface.js';

/** Color de la curva de cada canal. */
const CHANNEL_COLORS = Object.freeze({
  master: Object.freeze([235, 235, 235, 255]),
  red: Object.freeze([240, 90, 90, 255]),
  green: Object.freeze([90, 205, 120, 255]),
  blue: Object.freeze([100, 150, 255, 255]),
});
const GRID = Object.freeze([255, 255, 255, 28]);
const DIAGONAL = Object.freeze([255, 255, 255, 70]);
const POLYGON = Object.freeze([255, 255, 255, 110]);
const DARK = Object.freeze([0, 0, 0, 255]);

/** Margen del área de la gráfica y radios, en píxeles CSS. */
const PADDING = 8;
const POINT_RADIUS = 4;
const HIT_DISTANCE = 8;

/** Divisiones de la rejilla. */
const GRID_DIVISIONS = 4;

/** Longitud de los tramos de las líneas discontinuas, en pasos de Bresenham. */
const DASH = 4;

/** Separación mínima en x entre puntos consecutivos, para que la curva siga siendo función. */
const MIN_GAP = 1;

export class CurveEditor {
  /**
   * @param {HTMLCanvasElement} canvas Lienzo del editor.
   * @param {(params: object, dragging: boolean) => void} onChange Recibe las curvas y si hay un arrastre en curso.
   */
  constructor(canvas, onChange) {
    this.canvas = canvas;
    this.surface = new RasterSurface(canvas);
    this.onChange = onChange;
    this.method = CurveMethod.CATMULL_ROM;
    this.channel = 'master';
    this.curves = {};
    this.dragIndex = -1;
    this.resetCurves();

    canvas.addEventListener('pointerdown', (event) => this.handlePointerDown(event));
    canvas.addEventListener('pointermove', (event) => this.handlePointerMove(event));
    canvas.addEventListener('pointerup', (event) => this.handlePointerUp(event));
    canvas.addEventListener('dblclick', (event) => this.handleDoubleClick(event));
    new ResizeObserver(() => this.redraw()).observe(canvas);
  }

  /** Devuelve las cuatro curvas a la identidad, sin notificar. */
  resetCurves() {
    for (const channel of CURVE_CHANNELS) {
      this.curves[channel] = IDENTITY_CURVE.map(([x, y]) => [x, y]);
    }
    this.redraw();
  }

  /**
   * Parámetros de applyToneCurve: el método y una copia de las curvas.
   *
   * @returns {{method: string, master: number[][], red: number[][], green: number[][], blue: number[][]}}
   */
  get params() {
    const params = { method: this.method };
    for (const channel of CURVE_CHANNELS) {
      params[channel] = this.curves[channel].map(([x, y]) => [x, y]);
    }
    return params;
  }

  /**
   * Cambia la curva que se edita.
   *
   * @param {string} channel Uno de CURVE_CHANNELS.
   */
  setChannel(channel) {
    this.channel = channel;
    this.redraw();
  }

  /**
   * Cambia el método de construcción de todas las curvas y lo notifica.
   *
   * @param {string} method Uno de CurveMethod.
   */
  setMethod(method) {
    this.method = method;
    this.redraw();
    this.onChange(this.params, false);
  }

  /**
   * Transformación ventana-puerto de vista de niveles a píxeles del canvas,
   * con reflexión en y.
   *
   * @returns {number[]} Matriz homogénea 3x3.
   */
  viewMatrix() {
    const pad = PADDING * this.surface.pixelRatio;
    const width = this.surface.raster.width - 2 * pad;
    const height = this.surface.raster.height - 2 * pad;
    return compose(translate(pad, pad + height), scale(width / CHANNEL_MAX, -height / CHANNEL_MAX));
  }

  /**
   * Nivel [x, y] bajo el puntero, con la transformación inversa.
   *
   * @param {PointerEvent|MouseEvent} event
   * @returns {[number, number]}
   */
  toLevels(event) {
    const { x: px, y: py } = this.contentPoint(event);
    const ratio = this.surface.pixelRatio;
    const { x, y } = applyToPoint(invert(this.viewMatrix()), px * ratio, py * ratio);
    return [clamp(Math.round(x), 0, CHANNEL_MAX), clamp(Math.round(y), 0, CHANNEL_MAX)];
  }

  /**
   * Posición del puntero respecto al área de contenido del canvas, en
   * píxeles CSS. getBoundingClientRect incluye el borde, pero el dibujo
   * ocupa solo el contenido: se descuenta el ancho del borde (clientLeft,
   * clientTop).
   *
   * @param {PointerEvent|MouseEvent} event
   * @returns {{x: number, y: number}}
   */
  contentPoint(event) {
    const bounds = this.canvas.getBoundingClientRect();
    return {
      x: event.clientX - bounds.left - this.canvas.clientLeft,
      y: event.clientY - bounds.top - this.canvas.clientTop,
    };
  }

  /**
   * Índice del punto de la curva activa más cercano al puntero, si está a
   * menos de HIT_DISTANCE píxeles CSS; −1 si no hay ninguno.
   *
   * @param {PointerEvent|MouseEvent} event
   * @returns {number}
   */
  pointAt(event) {
    const pointer = this.contentPoint(event);
    const ratio = this.surface.pixelRatio;
    const view = this.viewMatrix();
    let best = -1;
    let bestDistance = HIT_DISTANCE;
    this.curves[this.channel].forEach(([x, y], index) => {
      const point = applyToPoint(view, x, y);
      const distance = Math.hypot(point.x / ratio - pointer.x, point.y / ratio - pointer.y);
      if (distance <= bestDistance) {
        best = index;
        bestDistance = distance;
      }
    });
    return best;
  }

  /**
   * Sobre un punto interior empieza a arrastrarlo; en otro lugar agrega un
   * punto nuevo en orden de x y empieza a arrastrarlo. Los extremos no se mueven.
   *
   * @param {PointerEvent} event
   */
  handlePointerDown(event) {
    if (event.button !== 0) {
      return;
    }
    const points = this.curves[this.channel];
    let index = this.pointAt(event);
    if (index === 0 || index === points.length - 1) {
      return;
    }
    if (index < 0) {
      const [x, y] = this.toLevels(event);
      const insertAt = points.findIndex(([px]) => px > x);
      if (insertAt <= 0 || x - points[insertAt - 1][0] < MIN_GAP || points[insertAt][0] - x < MIN_GAP) {
        return;
      }
      points.splice(insertAt, 0, [x, y]);
      index = insertAt;
    }
    this.dragIndex = index;
    this.canvas.setPointerCapture(event.pointerId);
    this.redraw();
    this.onChange(this.params, true);
  }

  /**
   * Mueve el punto arrastrado. Su x queda entre las de sus vecinos, para
   * que los puntos sigan ordenados y la curva siga siendo una función.
   *
   * @param {PointerEvent} event
   */
  handlePointerMove(event) {
    if (this.dragIndex < 0) {
      return;
    }
    const points = this.curves[this.channel];
    const [x, y] = this.toLevels(event);
    const minX = points[this.dragIndex - 1][0] + MIN_GAP;
    const maxX = points[this.dragIndex + 1][0] - MIN_GAP;
    points[this.dragIndex] = [clamp(x, minX, maxX), y];
    this.redraw();
    this.onChange(this.params, true);
  }

  /**
   * Termina el arrastre.
   *
   * @param {PointerEvent} event
   */
  handlePointerUp(event) {
    if (this.dragIndex < 0) {
      return;
    }
    this.dragIndex = -1;
    if (this.canvas.hasPointerCapture(event.pointerId)) {
      this.canvas.releasePointerCapture(event.pointerId);
    }
    this.redraw();
    this.onChange(this.params, false);
  }

  /**
   * Doble clic sobre un punto interior lo quita.
   *
   * @param {MouseEvent} event
   */
  handleDoubleClick(event) {
    const points = this.curves[this.channel];
    const index = this.pointAt(event);
    if (index > 0 && index < points.length - 1) {
      points.splice(index, 1);
      this.redraw();
      this.onChange(this.params, false);
    }
  }

  /**
   * Dibuja una curva como polilínea de los 256 niveles evaluados, recortada
   * al área de la gráfica (la curva de Catmull-Rom puede sobrepasarla).
   *
   * @param {number[][]} points Puntos de control.
   * @param {import('./rasterSurface.js').Rgba} color
   * @param {number[]} view Transformación de vista.
   * @param {import('../primitives/clip.js').ClipWindow} plotWindow Área de la gráfica.
   */
  drawCurve(points, color, view, plotWindow) {
    const values = sampleCurve(points, this.method);
    let previous = applyToPoint(view, 0, values[0]);
    for (let x = 1; x < values.length; x++) {
      const current = applyToPoint(view, x, values[x]);
      this.surface.line(Math.round(previous.x), Math.round(previous.y), Math.round(current.x), Math.round(current.y),
        () => color, plotWindow);
      previous = current;
    }
  }

  /** Redibuja la rejilla, la diagonal, las curvas y los puntos de control. */
  redraw() {
    const { surface } = this;
    if (!this.canvas.clientWidth) {
      return;
    }
    surface.begin();
    const view = this.viewMatrix();
    const corner0 = applyToPoint(view, 0, 0);
    const corner1 = applyToPoint(view, CHANNEL_MAX, CHANNEL_MAX);
    const plotWindow = {
      xMin: Math.round(corner0.x), yMin: Math.round(corner1.y),
      xMax: Math.round(corner1.x), yMax: Math.round(corner0.y),
    };
    const segment = (x0, y0, x1, y1, colorAt) => {
      const a = applyToPoint(view, x0, y0);
      const b = applyToPoint(view, x1, y1);
      surface.line(Math.round(a.x), Math.round(a.y), Math.round(b.x), Math.round(b.y), colorAt);
    };

    for (let k = 0; k <= GRID_DIVISIONS; k++) {
      const level = (CHANNEL_MAX * k) / GRID_DIVISIONS;
      segment(level, 0, level, CHANNEL_MAX, () => GRID);
      segment(0, level, CHANNEL_MAX, level, () => GRID);
    }
    segment(0, 0, CHANNEL_MAX, CHANNEL_MAX, (step) => (Math.floor(step / DASH) % 2 === 0 ? DIAGONAL : null));

    // Las otras curvas, tenues; la activa, encima y con sus puntos
    for (const channel of CURVE_CHANNELS) {
      if (channel !== this.channel) {
        const [r, g, b] = CHANNEL_COLORS[channel];
        this.drawCurve(this.curves[channel], [r, g, b, 70], view, plotWindow);
      }
    }
    const points = this.curves[this.channel];
    if (this.method === CurveMethod.BEZIER) {
      // Polígono de control: muestra que Bézier se aproxima a él sin tocar los puntos interiores
      for (let i = 1; i < points.length; i++) {
        segment(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1],
          (step) => (Math.floor(step / DASH) % 2 === 0 ? POLYGON : null));
      }
    }
    const color = CHANNEL_COLORS[this.channel];
    this.drawCurve(points, color, view, plotWindow);
    const radius = Math.round(POINT_RADIUS * surface.pixelRatio);
    points.forEach(([x, y], index) => {
      const point = applyToPoint(view, x, y);
      const fill = index === this.dragIndex ? DARK : color;
      surface.handle(Math.round(point.x), Math.round(point.y), radius, fill, DARK);
    });
    surface.commit();
  }
}
