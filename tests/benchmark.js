/**
 * Mediciones de tiempo de los filtros de color y de las transformaciones
 * según el número de píxeles, más los experimentos que justifican el mapeo
 * inverso, la composición de matrices en una sola interpolación, la
 * elección de algoritmos de primitivas, la convolución separable, la
 * previsualización reducida, la integración de las partículas, la
 * iluminación y la dimensión fractal del ruido.
 * Cada filtro se ejecuta una vez de calentamiento (para que el compilador
 * JIT optimice el ciclo) y luego RUNS veces; se reporta la mediana.
 *
 * Uso: servir el proyecto por HTTP y abrir /tests/benchmark.html.
 */
import { ImageBuffer } from '../src/core/ImageBuffer.js';
import {
  brightness,
  contrast,
  grayscale,
  invert,
  posterize,
  saturation,
  sepia,
  threshold,
} from '../src/filters/color.js';
import { convolve, convolveSeparable, gaussianBlur, sobel } from '../src/filters/convolution.js';
import { gaussianKernel, gaussianWeights1D } from '../src/filters/kernels.js';
import { CurveMethod, IDENTITY_CURVE, applyToneCurve } from '../src/curves/toneCurve.js';
import { DEFAULT_NOISE, applyNoise, createRandom, diamondSquare, gridSizeFor } from '../src/fractal/noise.js';
import { computeNormals } from '../src/lighting/normalMap.js';
import { DEFAULT_LIGHTING, ShadingModel, shade } from '../src/lighting/phong.js';
import { ParticleSystem } from '../src/particles/ParticleSystem.js';
import { PRESETS } from '../src/particles/presets.js';
import { midpointCircle } from '../src/primitives/circle.js';
import { clipLine } from '../src/primitives/clip.js';
import { bresenhamLine, ddaLine } from '../src/primitives/line.js';
import { cropBuffer } from '../src/transforms/crop.js';
import { IDENTITY_TRANSFORM, buildTransformMatrix, transformBuffer } from '../src/transforms/geometry.js';
import { rectifyPerspective } from '../src/transforms/homography.js';
import { Interpolation, downsampleBox } from '../src/transforms/sampling.js';
import { clampByte } from '../src/utils/clamp.js';
import { measure, median } from '../src/utils/perf.js';
import { computeHistogram } from '../src/ui/histogram.js';
import { OperationStage, Pipeline } from '../src/core/Pipeline.js';
import {
  estimateHurst,
  forwardMapping,
  highFrequencyEnergy,
  parametricCircle,
  toneCurveWithoutLut,
} from './reference.js';

/** Resoluciones de prueba de la especificación: 512×512, 1920×1080 y 4000×3000. */
const SIZES = [
  [512, 512],
  [1920, 1080],
  [4000, 3000],
];

/** Ejecuciones medidas por filtro y resolución. */
const RUNS = 5;

const PIXELS_PER_MEGAPIXEL = 1e6;

/**
 * Brillo calculado directamente por canal, sin tabla de consulta. Solo
 * existe como referencia para medir la ganancia de la LUT de brightness().
 *
 * @param {ImageBuffer} buffer
 * @param {number} amount Desplazamiento b.
 * @returns {ImageBuffer}
 */
function brightnessWithoutLut(buffer, amount) {
  const output = new ImageBuffer(buffer.width, buffer.height);
  const source = buffer.data;
  const target = output.data;
  for (let i = 0; i < source.length; i += 4) {
    target[i] = clampByte(source[i] + amount);
    target[i + 1] = clampByte(source[i + 1] + amount);
    target[i + 2] = clampByte(source[i + 2] + amount);
    target[i + 3] = source[i + 3];
  }
  return output;
}

/** Curva en S de contraste, para medir la curva de tono con y sin tabla de consulta. */
const S_CURVE = [[0, 0], [64, 40], [192, 215], [255, 255]];
const S_CURVE_PARAMS = {
  method: CurveMethod.CATMULL_ROM, master: S_CURVE, red: IDENTITY_CURVE, green: IDENTITY_CURVE, blue: IDENTITY_CURVE,
};

const FILTERS = [
  ['Grises BT.601', (buffer) => grayscale(buffer, { standard: 'bt601' })],
  ['Sepia', (buffer) => sepia(buffer)],
  ['Negativo', (buffer) => invert(buffer)],
  ['Brillo +40', (buffer) => brightness(buffer, { amount: 40 })],
  ['Brillo +40 sin LUT (referencia)', (buffer) => brightnessWithoutLut(buffer, 40)],
  ['Contraste +60', (buffer) => contrast(buffer, { amount: 60 })],
  ['Umbral 128', (buffer) => threshold(buffer, { level: 128 })],
  ['Posterización 4', (buffer) => posterize(buffer, { levels: 4 })],
  ['Saturación +50 %', (buffer) => saturation(buffer, { amount: 50 })],
  ['Curva de tono en S (LUT, maestra)', (buffer) => applyToneCurve(buffer, S_CURVE_PARAMS)],
  ['Curva de tono en S sin LUT (referencia)', (buffer) => toneCurveWithoutLut(buffer, S_CURVE)],
];

/**
 * Crea un buffer opaco con ruido pseudoaleatorio reproducible
 * (generador congruencial lineal con semilla fija).
 *
 * @param {number} width
 * @param {number} height
 * @returns {ImageBuffer}
 */
function noiseBuffer(width, height) {
  const buffer = new ImageBuffer(width, height);
  let seed = 12345;
  for (let i = 0; i < buffer.data.length; i++) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    buffer.data[i] = (i & 3) === 3 ? 255 : seed >>> 24;
  }
  return buffer;
}

const buffers = SIZES.map(([w, h]) => noiseBuffer(w, h));

/**
 * Mide una lista de casos sobre las tres resoluciones y produce una tabla
 * en Markdown. La columna ms/MP se calcula con los píxeles de ORIGEN.
 *
 * @param {string} title Encabezado de la primera columna.
 * @param {Array<[string, (buffer: ImageBuffer) => ImageBuffer]>} cases Nombre y función de cada caso.
 * @returns {string}
 */
function timingTable(title, cases) {
  const header = [title, ...SIZES.map(([w, h]) => `${w}×${h}`), 'ms / MP (4000×3000)'];
  const rows = [header, header.map(() => '---')];
  for (const [name, run] of cases) {
    const medians = buffers.map((buffer) => {
      run(buffer);
      const samples = Array.from({ length: RUNS }, () => measure(() => run(buffer)).ms);
      return median(samples);
    });
    const largest = buffers[buffers.length - 1];
    const megapixels = (largest.width * largest.height) / PIXELS_PER_MEGAPIXEL;
    rows.push([name, ...medians.map((ms) => ms.toFixed(1)), (medians[medians.length - 1] / megapixels).toFixed(2)]);
  }
  return rows.map((cells) => `| ${cells.join(' | ')} |`).join('\n');
}

/** Cuadrilátero de prueba de la perspectiva, relativo a la imagen. */
const TRAPEZOID = [[0.1, 0.05], [0.9, 0.12], [0.95, 0.95], [0.05, 0.9]];

const TRANSFORMS = [
  ['Rotación 30°, vecino más cercano', (b) => transformBuffer(b, { ...IDENTITY_TRANSFORM, rotation: 30, interpolation: Interpolation.NEAREST })],
  ['Rotación 30°, bilineal', (b) => transformBuffer(b, { ...IDENTITY_TRANSFORM, rotation: 30 })],
  ['Reflexión horizontal, bilineal', (b) => transformBuffer(b, { ...IDENTITY_TRANSFORM, flipX: true })],
  ['Escala 50 %, bilineal', (b) => transformBuffer(b, { ...IDENTITY_TRANSFORM, scaleX: 0.5, scaleY: 0.5 })],
  ['Sesgado X 0.3, bilineal', (b) => transformBuffer(b, { ...IDENTITY_TRANSFORM, shearX: 0.3 })],
  ['Recorte de la mitad central', (b) => cropBuffer(b, { x: b.width / 4, y: b.height / 4, width: b.width / 2, height: b.height / 2 })],
  ['Perspectiva (trapecio), vecino más cercano', (b) => rectifyPerspective(b, { corners: TRAPEZOID, interpolation: Interpolation.NEAREST })],
  ['Perspectiva (trapecio), bilineal', (b) => rectifyPerspective(b, { corners: TRAPEZOID, interpolation: Interpolation.BILINEAR })],
];

/**
 * Huecos del mapeo directo frente al inverso en rotaciones de distintos ángulos.
 *
 * @returns {string}
 */
function holesTable() {
  const source = buffers[1];
  const rows = ['| Ángulo | Píxeles de la región | Huecos, mapeo directo | % | Huecos, mapeo inverso (por construcción) |', '| --- | --- | --- | --- | --- |'];
  for (const angle of [0, 10, 30, 45, 90]) {
    const matrix = buildTransformMatrix(source.width, source.height, { ...IDENTITY_TRANSFORM, rotation: angle });
    const { holes, covered } = forwardMapping(source, matrix);
    rows.push(`| ${angle}° | ${covered} | ${holes} | ${((holes / covered) * 100).toFixed(2)} | 0 |`);
  }
  return rows.join('\n');
}

/**
 * Una sola interpolación frente a varias sucesivas: rotar 60° de una vez
 * contra seis rotaciones encadenadas de 10°, midiendo la nitidez.
 *
 * @returns {string}
 */
function accumulationTable() {
  const source = buffers[0];
  const rotateBy = (buffer, rotation) => transformBuffer(buffer, { ...IDENTITY_TRANSFORM, rotation });
  const once = rotateBy(source, 60);
  let chained = source;
  for (let step = 0; step < 6; step++) {
    chained = rotateBy(chained, 10);
  }
  const window = 200;
  const reference = highFrequencyEnergy(rotateBy(source, 0), window);
  const single = highFrequencyEnergy(once, window);
  const sequential = highFrequencyEnergy(chained, window);
  return [
    '| Caso (512×512, bilineal) | Energía de alta frecuencia | % del original |',
    '| --- | --- | --- |',
    `| Original | ${reference.toFixed(1)} | 100 |`,
    `| Rotación de 60° en una sola pasada | ${single.toFixed(1)} | ${((single / reference) * 100).toFixed(0)} |`,
    `| Seis rotaciones sucesivas de 10° | ${sequential.toFixed(1)} | ${((sequential / reference) * 100).toFixed(0)} |`,
  ].join('\n');
}

/**
 * Generador congruencial lineal con semilla fija: segmentos reproducibles.
 *
 * @param {number} seed
 * @returns {() => number} Número pseudoaleatorio en [0, 1).
 */
function random(seed) {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) >>> 0;
    return state / 2 ** 32;
  };
}

/**
 * Bresenham contra DDA sobre los mismos segmentos aleatorios: tiempo y
 * píxeles en que difieren.
 *
 * @returns {string}
 */
function linesTable() {
  const next = random(2024);
  const segments = Array.from({ length: 100_000 }, () => [0, 0, 0, 0].map(() => Math.floor(next() * 1000)));
  const timeOf = (algorithm) => {
    let pixels = 0;
    const run = () => {
      pixels = 0;
      segments.forEach(([x0, y0, x1, y1]) => algorithm(x0, y0, x1, y1, () => { pixels++; }));
    };
    run();
    const ms = median(Array.from({ length: RUNS }, () => measure(run).ms));
    return { ms, pixels };
  };
  const bresenham = timeOf(bresenhamLine);
  const dda = timeOf(ddaLine);

  let differentPixels = 0;
  let differentSegments = 0;
  // Píxeles a más de ½ de la recta ideal, medido sobre el eje menor
  const farOff = { bresenham: 0, dda: 0 };
  let tiePixels = 0;
  for (const [x0, y0, x1, y1] of segments) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const xMajor = Math.abs(dx) >= Math.abs(dy);
    const deviation = (x, y) => {
      if (dx === 0 && dy === 0) {
        return 0;
      }
      return xMajor ? Math.abs(y - (y0 + (dy * (x - x0)) / dx)) : Math.abs(x - (x0 + (dx * (y - y0)) / dy));
    };
    const a = [];
    const b = [];
    bresenhamLine(x0, y0, x1, y1, (x, y) => a.push([x, y]));
    ddaLine(x0, y0, x1, y1, (x, y) => b.push([x, y]));
    let differences = 0;
    a.forEach(([x, y], i) => {
      const [bx, by] = b[i];
      farOff.bresenham += deviation(x, y) > 0.5 + 1e-9 ? 1 : 0;
      farOff.dda += deviation(bx, by) > 0.5 + 1e-9 ? 1 : 0;
      if (x !== bx || y !== by) {
        differences++;
        // Empate: ambos candidatos están exactamente a ½ de la recta ideal
        const tie = Math.abs(deviation(x, y) - 0.5) < 1e-9 && Math.abs(deviation(bx, by) - 0.5) < 1e-9;
        tiePixels += tie ? 1 : 0;
      }
    });
    differentPixels += differences;
    differentSegments += differences > 0 ? 1 : 0;
  }
  return [
    `Segmentos aleatorios en 1000×1000: ${segments.length}; píxeles por pasada: ${bresenham.pixels}`,
    '',
    '| Algoritmo | Tiempo (ms) | ns por píxel | Operaciones por paso |',
    '| --- | --- | --- | --- |',
    `| Bresenham | ${bresenham.ms.toFixed(1)} | ${((bresenham.ms * 1e6) / bresenham.pixels).toFixed(2)} | Sumas y comparaciones enteras |`,
    `| DDA | ${dda.ms.toFixed(1)} | ${((dda.ms * 1e6) / dda.pixels).toFixed(2)} | 2 sumas en punto flotante y 2 redondeos |`,
    '',
    `Segmentos con al menos un píxel distinto: ${differentSegments} (${((differentSegments / segments.length) * 100).toFixed(2)} %); ` +
      `píxeles distintos: ${differentPixels} (${((differentPixels / bresenham.pixels) * 100).toFixed(3)} %), ` +
      `de los cuales son empates exactos a ½ píxel: ${tiePixels}`,
    `Píxeles a más de ½ de la recta ideal: Bresenham ${farOff.bresenham}, DDA ${farOff.dda}`,
  ].join('\n');
}

/**
 * Guías largas con zoom: recortar con Cohen-Sutherland antes de rasterizar
 * contra rasterizar todo y descartar píxel a píxel.
 *
 * @returns {string}
 */
function clippingTable() {
  const view = { xMin: 0, yMin: 0, xMax: 1919, yMax: 1079 };
  const next = random(7);
  // Guías de una imagen de 4000 px vista al 1600 %: segmentos de hasta 64 000 px
  const coordinate = () => Math.floor(next() * 64000) - 32000;
  const guides = Array.from({ length: 200 }, () => [coordinate(), coordinate(), coordinate(), coordinate()]);
  const run = (clipFirst) => {
    let visited = 0;
    let painted = 0;
    const plot = (x, y) => {
      visited++;
      if (x >= view.xMin && x <= view.xMax && y >= view.yMin && y <= view.yMax) {
        painted++;
      }
    };
    const pass = () => {
      visited = 0;
      painted = 0;
      for (const [x0, y0, x1, y1] of guides) {
        if (clipFirst) {
          const visible = clipLine(x0, y0, x1, y1, view);
          if (visible) {
            bresenhamLine(visible.x0, visible.y0, visible.x1, visible.y1, plot);
          }
        } else {
          bresenhamLine(x0, y0, x1, y1, plot);
        }
      }
    };
    pass();
    const ms = median(Array.from({ length: RUNS }, () => measure(pass).ms));
    return { ms, visited, painted };
  };
  const clipped = run(true);
  const unclipped = run(false);
  return [
    '| Estrategia | Tiempo (ms) | Píxeles recorridos | Píxeles visibles pintados |',
    '| --- | --- | --- | --- |',
    `| Recorte por píxel (sin Cohen-Sutherland) | ${unclipped.ms.toFixed(2)} | ${unclipped.visited} | ${unclipped.painted} |`,
    `| Cohen-Sutherland y luego Bresenham | ${clipped.ms.toFixed(2)} | ${clipped.visited} | ${clipped.painted} |`,
  ].join('\n');
}

/**
 * Punto medio contra circunferencia paramétrica de 360 pasos: píxeles
 * repetidos y huecos (puntos consecutivos que no son vecinos).
 *
 * @returns {string}
 */
function circlesTable() {
  const rows = [
    '| Radio | Punto medio: píxeles | Paramétrica (360 pasos): píxeles distintos | Paramétrica: repetidos | Paramétrica: huecos |',
    '| --- | --- | --- | --- | --- |',
  ];
  for (const radius of [10, 50, 200]) {
    const midpoint = new Set();
    midpointCircle(0, 0, radius, (x, y) => midpoint.add(`${x},${y}`));
    const parametric = [];
    parametricCircle(0, 0, radius, 360, (x, y) => parametric.push([x, y]));
    const unique = new Set(parametric.map(([x, y]) => `${x},${y}`));
    let gaps = 0;
    parametric.forEach(([x, y], i) => {
      const [nx, ny] = parametric[(i + 1) % parametric.length];
      gaps += Math.max(Math.abs(nx - x), Math.abs(ny - y)) > 1 ? 1 : 0;
    });
    rows.push(`| ${radius} | ${midpoint.size} | ${unique.size} | ${parametric.length - unique.size} | ${gaps} |`);
  }
  return rows.join('\n');
}

/**
 * Kernel de caja de lado impar, para medir el costo según el tamaño.
 *
 * @param {number} size
 * @returns {import('../src/filters/kernels.js').Kernel}
 */
function boxKernel(size) {
  return { size, weights: new Array(size * size).fill(1) };
}

const CONVOLUTIONS = [
  ['Genérica 3×3 (caja)', (b) => convolve(b, boxKernel(3))],
  ['Genérica 5×5 (caja)', (b) => convolve(b, boxKernel(5))],
  ['Genérica 7×7 (caja)', (b) => convolve(b, boxKernel(7))],
  ['Bordes de Sobel (magnitud)', (b) => sobel(b)],
];

/**
 * Convolución genérica contra separable para el mismo kernel gaussiano,
 * a 1920×1080: el costo de la genérica crece con lado², el de la
 * separable con 2·lado.
 *
 * @returns {string}
 */
function separableTable() {
  const source = buffers[1];
  const rows = [
    '| σ | Kernel | Genérica (ms) | Separable (ms) | Aceleración | Diferencia máxima |',
    '| --- | --- | --- | --- | --- | --- |',
  ];
  for (const sigma of [1, 2, 3]) {
    const kernel = gaussianKernel(sigma);
    const weights = gaussianWeights1D(sigma);
    const time = (run) => {
      run();
      return median(Array.from({ length: RUNS }, () => measure(run).ms));
    };
    const generic = time(() => convolve(source, kernel));
    const separable = time(() => convolveSeparable(source, weights, weights));
    const a = convolve(source, kernel).data;
    const b = convolveSeparable(source, weights, weights).data;
    let maxDifference = 0;
    for (let i = 0; i < a.length; i++) {
      maxDifference = Math.max(maxDifference, Math.abs(a[i] - b[i]));
    }
    rows.push(`| ${sigma} | ${kernel.size}×${kernel.size} | ${generic.toFixed(1)} | ${separable.toFixed(1)} | ` +
      `${(generic / separable).toFixed(1)}× | ${maxDifference} |`);
  }
  return rows.join('\n');
}

/**
 * Previsualización reducida contra cálculo completo para una cadena
 * típica sobre 4000×3000.
 *
 * @returns {string}
 */
function previewTable() {
  const source = buffers[2];
  const factor = 4;
  const chain = (buffer) => sepia(saturation(gaussianBlur(buffer, { sigma: 1 }), { amount: 40 }));
  const time = (run) => {
    run();
    return median(Array.from({ length: RUNS }, () => measure(run).ms));
  };
  const reduce = time(() => downsampleBox(source, factor));
  const preview = downsampleBox(source, factor);
  const full = time(() => chain(source));
  const reduced = time(() => chain(preview));
  return [
    '| Caso (gaussiano σ 1 + saturación + sepia) | Resolución | Tiempo (ms) |',
    '| --- | --- | --- |',
    `| Cálculo completo | 4000×3000 | ${full.toFixed(1)} |`,
    `| Vista previa 1/${factor} | ${preview.width}×${preview.height} | ${reduced.toFixed(1)} |`,
    `| Reducción por áreas (una vez por imagen) | 4000×3000 → ${preview.width}×${preview.height} | ${reduce.toFixed(1)} |`,
    '',
    `Aceleración durante el arrastre: ${(full / reduced).toFixed(1)}×`,
  ].join('\n');
}

/**
 * Costo de un cuadro de animación (simular, limpiar la capa, dibujar y
 * volcarla con putImageData) según el preajuste y las partículas vivas,
 * sobre una capa de 1280×720. El sistema se mantiene lleno elevando la
 * densidad, de modo que cada cuadro emite las que mueren.
 *
 * @returns {string}
 */
function particlesTable() {
  const layer = new ImageBuffer(1280, 720);
  const canvas = new OffscreenCanvas(layer.width, layer.height);
  const context = canvas.getContext('2d');
  const frameSeconds = 1 / 60;
  const rows = [
    '| Preajuste | Partículas | ms por cuadro | Cuadros por segundo posibles |',
    '| --- | --- | --- | --- |',
  ];
  // Densidades realistas (100 % y 300 %, el máximo de la interfaz) y luego cantidades forzadas
  const scenarios = [{ density: 1 }, { density: 3 }, ...[500, 1000, 2000, 4000].map((count) => ({ count }))];
  for (const key of ['snow', 'sparkles', 'bokeh']) {
    for (const { density, count } of scenarios) {
      const system = new ParticleSystem(count ? { maxParticles: count } : {});
      system.configure(key);
      system.setBounds(layer.width, layer.height);
      system.density = density ?? 1e6;
      system.prewarm();
      const frame = () => {
        system.step(frameSeconds);
        layer.data.fill(0);
        system.render(layer);
        context.putImageData(layer.toImageData(), 0, 0);
      };
      for (let i = 0; i < 5; i++) {
        frame();
      }
      const ms = median(Array.from({ length: 30 }, () => measure(frame).ms));
      const label = density ? `${PRESETS[key].label}, densidad ${density * 100} %` : PRESETS[key].label;
      rows.push(`| ${label} | ${system.count} | ${ms.toFixed(2)} | ${Math.floor(1000 / ms)} |`);
    }
  }
  return rows.join('\n');
}

/**
 * Euler explícito contra semi-implícito en un oscilador armónico
 * x'' = −ω²·x (ω = 2π, un ciclo por segundo), desde x = 1, v = 0, con
 * dt = 1/30 s. La energía E = ½v² + ½ω²x² debería conservarse.
 *
 * @returns {string}
 */
function integrationTable() {
  const omega = 2 * Math.PI;
  const dt = 1 / 30;
  const energy = (x, v) => 0.5 * v * v + 0.5 * omega * omega * x * x;
  const initial = energy(1, 0);
  const rows = [
    '| Tiempo simulado | E / E₀, Euler explícito | E / E₀, Euler semi-implícito |',
    '| --- | --- | --- |',
  ];
  let explicit = { x: 1, v: 0 };
  let semi = { x: 1, v: 0 };
  for (let step = 1; step <= 300; step++) {
    // Explícito: la posición usa la velocidad ANTERIOR
    explicit = { x: explicit.x + explicit.v * dt, v: explicit.v - omega * omega * explicit.x * dt };
    // Semi-implícito: primero la velocidad, luego la posición con la velocidad NUEVA
    const v = semi.v - omega * omega * semi.x * dt;
    semi = { x: semi.x + v * dt, v };
    if (step % 60 === 0 || step === 30) {
      rows.push(`| ${(step * dt).toFixed(0)} s | ${(energy(explicit.x, explicit.v) / initial).toFixed(2)} | ` +
        `${(energy(semi.x, semi.v) / initial).toFixed(3)} |`);
    }
  }
  return rows.join('\n');
}

/**
 * Costo de la iluminación: el mapa de normales (luma y dos convoluciones
 * de Sobel) y el sombreado por píxel, por separado, a cada resolución.
 *
 * @returns {string}
 */
function lightingTable() {
  const rows = [
    '| Resolución | Mapa de normales (ms) | Sombreado Blinn-Phong (ms) | Sombreado Phong (ms) | Total sin caché (ms) |',
    '| --- | --- | --- | --- | --- |',
  ];
  for (const buffer of buffers) {
    const time = (run) => {
      run();
      return median(Array.from({ length: RUNS }, () => measure(run).ms));
    };
    // Cada medición del mapa usa una fuerza distinta para que la caché no acierte
    let strength = 1;
    const normalsMs = time(() => computeNormals(buffer, (strength += 0.001)));
    computeNormals(buffer, DEFAULT_LIGHTING.strength);
    const blinnMs = time(() => shade(buffer, DEFAULT_LIGHTING));
    const phongMs = time(() => shade(buffer, { ...DEFAULT_LIGHTING, model: ShadingModel.PHONG }));
    rows.push(`| ${buffer.width}×${buffer.height} | ${normalsMs.toFixed(1)} | ${blinnMs.toFixed(1)} | ` +
      `${phongMs.toFixed(1)} | ${(normalsMs + blinnMs).toFixed(1)} |`);
  }
  return rows.join('\n');
}

/**
 * Costo del ruido fractal: generar el campo por tamaño de rejilla y
 * mezclarlo con la imagen por resolución (con el campo ya en caché).
 *
 * @returns {string}
 */
function noiseCostTable() {
  const time = (run) => {
    run();
    return median(Array.from({ length: RUNS }, () => measure(run).ms));
  };
  const rows = ['| Rejilla | Puntos | Generar el campo (ms) |', '| --- | --- | --- |'];
  for (const size of [513, 1025, 2049]) {
    let seed = 1;
    const ms = time(() => diamondSquare(size, 0.6, createRandom(seed++)));
    rows.push(`| ${size}×${size} | ${(size * size).toLocaleString('es-MX')} | ${ms.toFixed(1)} |`);
  }
  rows.push('', '| Imagen | Rejilla usada | Mezclar con la imagen (ms, campo en caché) |', '| --- | --- | --- |');
  for (const buffer of buffers) {
    const ms = time(() => applyNoise(buffer, DEFAULT_NOISE));
    const size = gridSizeFor(Math.max(buffer.width, buffer.height));
    rows.push(`| ${buffer.width}×${buffer.height} | ${size}×${size} | ${ms.toFixed(1)} |`);
  }
  return rows.join('\n');
}

/**
 * Validación de la relación D = 3 − H: se genera ruido con varios H y se
 * estima su exponente con el variograma, promediando cinco semillas.
 *
 * @returns {string}
 */
function hurstTable() {
  const size = 1025;
  const lags = [2, 4, 8, 16, 32];
  const rows = [
    '| H pedido | H estimado (media de 5 semillas) | D = 3 − H pedido | D estimado |',
    '| --- | --- | --- | --- |',
  ];
  for (const hurst of [0.2, 0.4, 0.6, 0.8]) {
    const estimates = [1, 2, 3, 4, 5].map((seed) => estimateHurst(diamondSquare(size, hurst, createRandom(seed)), size, lags));
    const mean = estimates.reduce((a, b) => a + b, 0) / estimates.length;
    rows.push(`| ${hurst.toFixed(1)} | ${mean.toFixed(3)} | ${(3 - hurst).toFixed(2)} | ${(3 - mean).toFixed(2)} |`);
  }
  return rows.join('\n');
}

/**
 * Costo del historial: tamaño y tiempo de serializar y restaurar un estado
 * típico (siete operaciones, incluidas curva de tono y perspectiva), frente
 * a guardar una copia de la imagen completa.
 *
 * @returns {string}
 */
function historyTable() {
  const pipeline = new Pipeline();
  pipeline.setSource(buffers[0]);
  const identityFn = (buffer) => buffer;
  const operations = [
    ['brightness', { amount: 40 }, OperationStage.PIXEL],
    ['contrast', { amount: 25 }, OperationStage.PIXEL],
    ['transform', { ...IDENTITY_TRANSFORM, rotation: 12, scaleX: 1.2 }, OperationStage.GEOMETRY],
    ['toneCurve', S_CURVE_PARAMS, OperationStage.PIXEL],
    ['noise', DEFAULT_NOISE, OperationStage.PIXEL],
    ['lighting', DEFAULT_LIGHTING, OperationStage.PIXEL],
    ['perspective', { corners: TRAPEZOID, interpolation: Interpolation.BILINEAR }, OperationStage.PERSPECTIVE],
  ];
  for (const [type, params, stage] of operations) {
    pipeline.addOperation({ type, params, fn: identityFn, stage });
  }
  const repetitions = 1000;
  const state = JSON.stringify(pipeline.snapshot());
  const serialize = measure(() => {
    for (let k = 0; k < repetitions; k++) {
      JSON.stringify(pipeline.snapshot());
    }
  }).ms / repetitions;
  const restore = measure(() => {
    for (let k = 0; k < repetitions; k++) {
      pipeline.restore(JSON.parse(state), () => identityFn);
    }
  }).ms / repetitions;
  const [width, height] = SIZES[SIZES.length - 1];
  const imageBytes = width * height * 4;
  return [
    '| Concepto | Valor |',
    '| --- | --- |',
    `| Tamaño de un estado (7 operaciones) | ${state.length} bytes |`,
    `| Serializar (snapshot + JSON) | ${(serialize * 1000).toFixed(1)} µs |`,
    `| Restaurar (JSON + restore) | ${(restore * 1000).toFixed(1)} µs |`,
    `| Copia de una imagen de ${width}×${height} | ${(imageBytes / 1e6).toFixed(0)} MB |`,
    `| 30 estados serializados contra 30 copias | ${((30 * state.length) / 1024).toFixed(1)} KB contra ${((30 * imageBytes) / 1e9).toFixed(2)} GB |`,
  ].join('\n');
}

const environment = `Navegador: ${navigator.userAgent}\nNúcleos lógicos: ${navigator.hardwareConcurrency}\n` +
  `Ejecuciones por celda: ${RUNS} (mediana, tras 1 de calentamiento). Tiempos en ms.`;
document.getElementById('results').textContent = [
  environment,
  '## Filtros de color',
  timingTable('Filtro', FILTERS),
  '## Transformaciones geométricas',
  timingTable('Transformación', TRANSFORMS),
  '## Histograma RGB y estadísticas de luma',
  timingTable('Cálculo', [['Histograma de 3 canales + μ, σ y saturados', (buffer) => computeHistogram(buffer)]]),
  '## Historial: estados serializados contra copias de la imagen',
  historyTable(),
  '## Mapeo directo contra inverso (1920×1080)',
  holesTable(),
  '## Interpolación única contra sucesiva',
  accumulationTable(),
  '## Convolución según el tamaño del kernel',
  timingTable('Convolución', CONVOLUTIONS),
  '## Convolución genérica contra separable (gaussiano, 1920×1080)',
  separableTable(),
  '## Previsualización reducida contra cálculo completo',
  previewTable(),
  '## Iluminación: mapa de normales y sombreado',
  lightingTable(),
  '## Ruido fractal: costo',
  noiseCostTable(),
  '## Ruido fractal: exponente de Hurst estimado por variograma (rejilla 1025×1025)',
  hurstTable(),
  '## Partículas: costo por cuadro según la cantidad (capa de 1280×720)',
  particlesTable(),
  '## Integración numérica: Euler explícito contra semi-implícito',
  integrationTable(),
  '## Primitivas: Bresenham contra DDA',
  linesTable(),
  '## Primitivas: recorte de guías largas (zoom 1600 %, vista de 1920×1080)',
  clippingTable(),
  '## Primitivas: punto medio contra circunferencia paramétrica',
  circlesTable(),
].join('\n\n');
