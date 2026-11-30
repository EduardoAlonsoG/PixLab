/**
 * Genera las figuras comparativas de las fases 3 y 3.5 con el código real
 * del proyecto. La imagen de prueba se dibuja con la API de canvas solo
 * como entrada; las transformaciones usan src/transforms y las
 * circunferencias src/primitives.
 *
 * Uso: servir el proyecto por HTTP y abrir /tests/comparativas.html.
 */
import { ImageBuffer } from '../src/core/ImageBuffer.js';
import { SobelMode, gaussianBlur, sobel } from '../src/filters/convolution.js';
import { DEFAULT_LIGHTING, ShadingModel, shade } from '../src/lighting/phong.js';
import { CurveMethod, sampleCurve } from '../src/curves/toneCurve.js';
import { midpointCircle, midpointDisc } from '../src/primitives/circle.js';
import { bresenhamLine } from '../src/primitives/line.js';
import { cropBuffer } from '../src/transforms/crop.js';
import { IDENTITY_TRANSFORM, buildTransformMatrix, transformBuffer } from '../src/transforms/geometry.js';
import { Interpolation } from '../src/transforms/sampling.js';
import { createRandom, diamondSquare } from '../src/fractal/noise.js';
import { estimateHurst, forwardMapping, parametricCircle } from './reference.js';

/** Lado de la región que se muestra en cada panel. */
const PANEL = 96;

/** Lado de los paneles de convolución, que muestran la imagen completa de prueba. */
const CONVOLUTION_PANEL = 320;

/**
 * Imagen de prueba con bordes nítidos en varias direcciones: tablero,
 * líneas finas y círculos, que hacen visibles los artefactos de muestreo.
 *
 * @returns {ImageBuffer}
 */
function testPattern() {
  const size = 320;
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f2f2f2';
  ctx.fillRect(0, 0, size, size);
  for (let y = 0; y < size; y += 16) {
    for (let x = (y / 16) % 2 === 0 ? 0 : 16; x < size; x += 32) {
      ctx.fillStyle = '#1e3a8a';
      ctx.fillRect(x, y, 16, 16);
    }
  }
  ctx.strokeStyle = '#dc2626';
  ctx.lineWidth = 2;
  for (let r = 20; r < 160; r += 18) {
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  return ImageBuffer.fromImageData(ctx.getImageData(0, 0, size, size));
}

/**
 * Dibuja la región central de 96×96 de un buffer en un canvas del documento.
 *
 * @param {string} id Identificador del canvas.
 * @param {ImageBuffer} buffer Resultado completo.
 */
function showCenter(id, buffer) {
  const region = cropBuffer(buffer, {
    x: Math.floor(buffer.width / 2 - PANEL / 2),
    y: Math.floor(buffer.height / 2 - PANEL / 2),
    width: PANEL,
    height: PANEL,
  });
  document.getElementById(id).getContext('2d').putImageData(region.toImageData(), 0, 0);
}

/**
 * Calcula y dibuja las tres comparativas sobre una imagen.
 *
 * @param {ImageBuffer} source
 */
function render(source) {
  const rotation30 = { ...IDENTITY_TRANSFORM, rotation: 30 };

  const { result, holes, covered } = forwardMapping(source, buildTransformMatrix(source.width, source.height, rotation30));
  showCenter('forward', result);
  document.getElementById('forward-caption').textContent =
    `Mapeo directo: ${holes} huecos (${((holes / covered) * 100).toFixed(1)} % de la región)`;
  showCenter('inverse', transformBuffer(source, { ...rotation30, interpolation: Interpolation.NEAREST }));

  showCenter('nearest', transformBuffer(source, { ...rotation30, interpolation: Interpolation.NEAREST }));
  showCenter('bilinear', transformBuffer(source, rotation30));

  showCenter('single', transformBuffer(source, { ...IDENTITY_TRANSFORM, rotation: 60 }));
  let chained = source;
  for (let step = 0; step < 6; step++) {
    chained = transformBuffer(chained, { ...IDENTITY_TRANSFORM, rotation: 10 });
  }
  showCenter('chained', chained);

  const showWhole = (id, buffer) => {
    const fitted = cropBuffer(buffer, { x: 0, y: 0, width: CONVOLUTION_PANEL, height: CONVOLUTION_PANEL });
    document.getElementById(id).getContext('2d').putImageData(fitted.toImageData(), 0, 0);
  };
  showWhole('conv-original', source);
  showWhole('conv-gaussian', gaussianBlur(source, { sigma: 2 }));
  showWhole('conv-magnitude', sobel(source, { mode: SobelMode.MAGNITUDE }));
  showWhole('conv-direction', sobel(source, { mode: SobelMode.DIRECTION }));
}

/**
 * Dibuja una circunferencia de radio 200 con un algoritmo y muestra la
 * región que rodea su punto a 45°, donde la paramétrica deja huecos.
 *
 * @param {string} id Identificador del canvas.
 * @param {(cx: number, cy: number, r: number, plot: Function) => void} draw
 * @returns {number} Píxeles distintos pintados.
 */
function showCircle(id, draw) {
  const radius = 200;
  const size = 2 * radius + PANEL;
  const buffer = new ImageBuffer(size, size);
  buffer.data.fill(255);
  const center = size / 2;
  const painted = new Set();
  draw(center, center, radius, (x, y) => {
    buffer.setPixel(x, y, 20, 40, 140);
    painted.add(`${x},${y}`);
  });
  const offset = Math.round(radius * Math.SQRT1_2);
  const region = cropBuffer(buffer, {
    x: center + offset - PANEL / 2,
    y: center - offset - PANEL / 2,
    width: PANEL,
    height: PANEL,
  });
  document.getElementById(id).getContext('2d').putImageData(region.toImageData(), 0, 0);
  return painted.size;
}

/**
 * Campo de alturas en escala de grises: tres cúpulas cosenoidales sobre
 * una base plana, h ∈ [0, 1] codificado como gris 255·h. Los anillos que
 * se ven en el término especular son la cuantización a 8 bits de h.
 *
 * @returns {ImageBuffer}
 */
function heightPattern() {
  const size = CONVOLUTION_PANEL;
  const buffer = new ImageBuffer(size, size);
  const domes = [[0.35, 0.35, 0.22], [0.72, 0.4, 0.16], [0.5, 0.75, 0.2]];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Base clara: el color de la imagen es el propio campo de alturas
      let h = 0.6;
      for (const [cx, cy, r] of domes) {
        const d = Math.hypot(x / size - cx, y / size - cy) / r;
        if (d < 1) {
          h += 0.38 * (0.5 + 0.5 * Math.cos(Math.PI * d));
        }
      }
      const gray = Math.min(255, Math.round(255 * h));
      buffer.setPixel(x, y, gray, gray, gray, 255);
    }
  }
  return buffer;
}

/** Figura 6: el modelo de iluminación término a término. */
function renderLighting() {
  const surface = heightPattern();
  const light = { ...DEFAULT_LIGHTING, lightX: 0.2, lightY: 0.2, lightZ: 0.6, strength: 6 };
  const draw = (id, params) => {
    document.getElementById(id).getContext('2d').putImageData(shade(surface, { ...light, ...params }).toImageData(), 0, 0);
  };
  draw('light-normals', { model: ShadingModel.NORMALS });
  draw('light-diffuse', { ambient: 0, diffuse: 1, specular: 0 });
  draw('light-specular', { ambient: 0, diffuse: 0, specular: 1, shininess: 24 });
  draw('light-full', { ambient: 0.25, diffuse: 0.9, specular: 0.6, shininess: 24 });
  draw('light-phong', { ambient: 0.25, diffuse: 0.9, specular: 0.6, shininess: 24, model: ShadingModel.PHONG });
  draw('light-blinn96', { ambient: 0.25, diffuse: 0.9, specular: 0.6, shininess: 96 });
}

renderLighting();

/** Figura 7: Catmull-Rom contra Bézier sobre los mismos puntos de control. */
function renderCurves() {
  const size = CONVOLUTION_PANEL;
  const pad = 16;
  const buffer = new ImageBuffer(size, size);
  buffer.data.fill(255);
  // Ventana [0, 255]² → puerto de vista con el eje y hacia arriba
  const toPixel = (x, y) => [Math.round(pad + (x / 255) * (size - 2 * pad)), Math.round(size - pad - (y / 255) * (size - 2 * pad))];
  const plot = (color) => (x, y) => buffer.setPixel(x, y, ...color, 255);
  const polyline = (points, color, dashed = false) => {
    for (let i = 1; i < points.length; i++) {
      const [x0, y0] = toPixel(...points[i - 1]);
      const [x1, y1] = toPixel(...points[i]);
      bresenhamLine(x0, y0, x1, y1, (x, y, step) => {
        if (!dashed || Math.floor(step / 4) % 2 === 0) {
          plot(color)(x, y);
        }
      });
    }
  };
  for (let k = 0; k <= 4; k++) {
    polyline([[64 * k, 0], [64 * k, 255]], [225, 225, 225]);
    polyline([[0, 64 * k], [255, 64 * k]], [225, 225, 225]);
  }
  const control = [[0, 0], [60, 170], [160, 40], [255, 255]];
  polyline(control, [150, 150, 150], true);
  for (const [method, color] of [[CurveMethod.CATMULL_ROM, [230, 110, 20]], [CurveMethod.BEZIER, [30, 80, 200]]]) {
    const values = sampleCurve(control, method);
    polyline(Array.from(values, (y, x) => [x, Math.max(-20, Math.min(275, y))]), color);
  }
  for (const [x, y] of control) {
    const [cx, cy] = toPixel(x, y);
    midpointDisc(cx, cy, 4, (xStart, xEnd, row) => {
      for (let column = xStart; column <= xEnd; column++) {
        plot([20, 20, 20])(column, row);
      }
    });
  }
  document.getElementById('curves').getContext('2d').putImageData(buffer.toImageData(), 0, 0);
}

renderCurves();

/** Figura 8: el mismo ruido con tres exponentes de Hurst, con su H estimado. */
function renderNoise() {
  const size = 513;
  for (const [id, hurst] of [['noise-low', 0.2], ['noise-mid', 0.5], ['noise-high', 0.8]]) {
    const field = diamondSquare(size, hurst, createRandom(4));
    const panel = new ImageBuffer(CONVOLUTION_PANEL, CONVOLUTION_PANEL);
    for (let y = 0; y < CONVOLUTION_PANEL; y++) {
      for (let x = 0; x < CONVOLUTION_PANEL; x++) {
        const gray = Math.round(255 * field[y * size + x]);
        panel.setPixel(x, y, gray, gray, gray, 255);
      }
    }
    document.getElementById(id).getContext('2d').putImageData(panel.toImageData(), 0, 0);
    const estimated = estimateHurst(field, size, [2, 4, 8, 16, 32]);
    document.getElementById(`${id}-caption`).textContent =
      `H = ${hurst} (D = ${(3 - hurst).toFixed(1)}); estimado por variograma: H = ${estimated.toFixed(2)}`;
  }
}

renderNoise();

const midpointPixels = showCircle('circle-midpoint', midpointCircle);
document.getElementById('circle-midpoint-caption').textContent = `Punto medio: ${midpointPixels} píxeles, cerrada`;
const parametricPixels = showCircle('circle-parametric', (cx, cy, r, plot) => parametricCircle(cx, cy, r, 360, plot));
document.getElementById('circle-parametric-caption').textContent =
  `Paramétrica, 360 pasos: ${parametricPixels} píxeles, con huecos`;

document.getElementById('photo').addEventListener('change', async (event) => {
  const [file] = event.target.files;
  if (file) {
    const image = new Image();
    image.src = URL.createObjectURL(file);
    await image.decode();
    render(ImageBuffer.fromImageElement(image));
    URL.revokeObjectURL(image.src);
  }
});

render(testPattern());
