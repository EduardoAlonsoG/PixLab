/**
 * Pruebas unitarias de los módulos de núcleo y filtros. Los valores
 * esperados se calcularon a mano con las fórmulas de docs/tecnicas.md,
 * no con el propio código bajo prueba.
 *
 * Uso: servir el proyecto por HTTP y abrir /tests/index.html.
 */
import { BorderMode, ImageBuffer } from '../src/core/ImageBuffer.js';
import { OperationStage, Pipeline } from '../src/core/Pipeline.js';
import {
  brightness,
  contrast,
  contrastFactor,
  grayscale,
  hsvToRgb,
  invert,
  posterize,
  rgbToHsv,
  saturation,
  sepia,
  threshold,
} from '../src/filters/color.js';
import {
  SobelMode,
  applyKernel,
  convolve,
  convolveSeparable,
  gaussianBlur,
  sobel,
  sobelGradient,
} from '../src/filters/convolution.js';
import { KERNELS, gaussianKernel, gaussianWeights1D } from '../src/filters/kernels.js';
import { BlendMode, blendAdditive, blendOver, flattenLayers, flattenOnto } from '../src/core/compositing.js';
import { DEFAULT_HISTORY_LIMIT, History } from '../src/core/History.js';
import { bezierPoint, catmullRomSlopes, evaluateCatmullRom, hermite, hermiteBasis } from '../src/curves/interpolation.js';
import {
  CurveMethod,
  IDENTITY_CURVE,
  applyToneCurve,
  buildCurveLut,
  composeLuts,
  isIdentityCurve,
  sampleCurve,
} from '../src/curves/toneCurve.js';
import {
  DEFAULT_NOISE,
  NoiseBlend,
  applyNoise,
  blendNoise,
  createRandom,
  diamondSquare,
  gridSizeFor,
} from '../src/fractal/noise.js';
import { computeNormals } from '../src/lighting/normalMap.js';
import { DEFAULT_LIGHTING, ShadingModel, lightingTerms, shade } from '../src/lighting/phong.js';
import { Particle } from '../src/particles/Particle.js';
import { ParticleSystem } from '../src/particles/ParticleSystem.js';
import { PRESETS, linearFade } from '../src/particles/presets.js';
import { midpointCircle, midpointDisc } from '../src/primitives/circle.js';
import { OutCode, clipLine, outCode } from '../src/primitives/clip.js';
import { bresenhamLine, ddaLine } from '../src/primitives/line.js';
import { clampCropRect, cropBuffer } from '../src/transforms/crop.js';
import {
  IDENTITY_TRANSFORM,
  MAX_OUTPUT_PIXELS,
  applyAffine,
  boundingBox,
  buildTransformMatrix,
  isIdentityTransform,
  transformBuffer,
} from '../src/transforms/geometry.js';
import {
  applyToPoint,
  compose,
  degreesToRadians,
  identity,
  invert as invertMatrix,
  multiply,
  rotate,
  scale,
  shear,
  translate,
} from '../src/transforms/matrix.js';
import {
  IDENTITY_CORNERS,
  applyHomography,
  homographyFromPoints,
  isConvexQuad,
  isIdentityPerspective,
  rectifiedSize,
  rectifyPerspective,
  solveLinearSystem,
} from '../src/transforms/homography.js';
import { Interpolation, downsampleBox, sampleBilinear } from '../src/transforms/sampling.js';
import { computeHistogram } from '../src/ui/histogram.js';

const results = [];

/**
 * Registra una prueba con nombre y resultado.
 *
 * @param {string} name Descripción de la prueba.
 * @param {() => boolean} check Devuelve true si la prueba pasa.
 */
function test(name, check) {
  try {
    results.push({ name, passed: check() === true });
  } catch (error) {
    results.push({ name: `${name} (${error.message})`, passed: false });
  }
}

/**
 * Crea un buffer de una fila a partir de una lista de píxeles RGBA.
 *
 * @param {number[][]} pixels Lista de [r, g, b, a].
 * @returns {ImageBuffer}
 */
function row(pixels) {
  return new ImageBuffer(pixels.length, 1, new Uint8ClampedArray(pixels.flat()));
}

/**
 * Lee todos los píxeles de un buffer como arreglos [r, g, b, a].
 *
 * @param {ImageBuffer} buffer
 * @returns {number[][]}
 */
function pixelsOf(buffer) {
  const pixels = [];
  for (let i = 0; i < buffer.data.length; i += 4) {
    pixels.push(Array.from(buffer.data.subarray(i, i + 4)));
  }
  return pixels;
}

/**
 * Compara dos listas de píxeles.
 *
 * @param {number[][]} actual
 * @param {number[][]} expected
 * @returns {boolean}
 */
function samePixels(actual, expected) {
  return JSON.stringify(actual) === JSON.stringify(expected);
}

// --- ImageBuffer -------------------------------------------------------------

test('ImageBuffer: setPixel acota y redondea', () => {
  const buffer = new ImageBuffer(2, 2);
  buffer.setPixel(1, 1, 300, -5, 12.6, 128);
  const { r, g, b, a } = buffer.getPixel(1, 1);
  return r === 255 && g === 0 && b === 13 && a === 128;
});

test('ImageBuffer: índice (y·ancho + x)·4', () => new ImageBuffer(3, 2).indexOf(2, 1) === 20);

test('ImageBuffer: borde clamp repite el píxel del borde', () => {
  const buffer = row([[10, 0, 0, 255], [20, 0, 0, 255]]);
  return buffer.getPixel(-5, 0).r === 10 && buffer.getPixel(9, 3).r === 20;
});

test('ImageBuffer: borde transparente devuelve (0,0,0,0)', () => {
  const buffer = row([[10, 10, 10, 255]]);
  buffer.borderMode = BorderMode.TRANSPARENT;
  return buffer.getPixel(1, 0).a === 0;
});

test('ImageBuffer: clone es copia profunda', () => {
  const original = row([[1, 2, 3, 255]]);
  const copy = original.clone();
  copy.setPixel(0, 0, 9, 9, 9);
  return original.getPixel(0, 0).r === 1;
});

// --- Filtros de color --------------------------------------------------------

const RED = [255, 0, 0, 255];

test('Grises BT.601 de rojo puro: 0.299·255 = 76.2 → 76', () =>
  samePixels(pixelsOf(grayscale(row([RED]), { standard: 'bt601' })), [[76, 76, 76, 255]]));

test('Grises BT.709 de rojo puro: 0.2126·255 = 54.2 → 54', () =>
  samePixels(pixelsOf(grayscale(row([RED]), { standard: 'bt709' })), [[54, 54, 54, 255]]));

test('Grises promedio de rojo puro: 255/3 = 85', () =>
  samePixels(pixelsOf(grayscale(row([RED]), { standard: 'average' })), [[85, 85, 85, 255]]));

test('Grises: el promedio iguala azul y verde puros, BT.601 no', () => {
  const pair = row([[0, 0, 255, 255], [0, 255, 0, 255]]);
  const [blueAvg, greenAvg] = pixelsOf(grayscale(pair, { standard: 'average' }));
  const [blue601, green601] = pixelsOf(grayscale(pair, { standard: 'bt601' }));
  return blueAvg[0] === greenAvg[0] && blue601[0] === 29 && green601[0] === 150;
});

test('Sepia de (10,20,30) → (25,22,17)', () =>
  samePixels(pixelsOf(sepia(row([[10, 20, 30, 255]]))), [[25, 22, 17, 255]]));

test('Sepia de blanco se acota: (344.5, 306.8, 238.9) → (255,255,239)', () =>
  samePixels(pixelsOf(sepia(row([[255, 255, 255, 255]]))), [[255, 255, 239, 255]]));

test('Negativo: 255 − C, alfa intacto', () =>
  samePixels(pixelsOf(invert(row([[0, 128, 255, 90]]))), [[255, 127, 0, 90]]));

test('Brillo +50 acota en 255 y −50 en 0', () =>
  samePixels(pixelsOf(brightness(row([[10, 220, 30, 255]]), { amount: 50 })), [[60, 255, 80, 255]]) &&
  samePixels(pixelsOf(brightness(row([[30, 100, 0, 255]]), { amount: -50 })), [[0, 50, 0, 255]]));

test('Contraste: F(0) = 1, F(−255) = 0, F(255) = 129.5', () =>
  contrastFactor(0) === 1 && contrastFactor(-255) === 0 && Math.abs(contrastFactor(255) - 129.5) < 1e-9);

test('Contraste 0 es la identidad', () =>
  samePixels(pixelsOf(contrast(row([[12, 128, 250, 255]]), { amount: 0 })), [[12, 128, 250, 255]]));

test('Contraste −255 lleva todo a gris medio 128', () =>
  samePixels(pixelsOf(contrast(row([[0, 77, 255, 255]]), { amount: -255 })), [[128, 128, 128, 255]]));

test('Umbral 128: gris 128 → blanco, gris 127 → negro', () =>
  samePixels(
    pixelsOf(threshold(row([[128, 128, 128, 255], [127, 127, 127, 255]]), { level: 128 })),
    [[255, 255, 255, 255], [0, 0, 0, 255]],
  ));

test('Posterización a 2 niveles: 127 → 0, 128 → 255', () =>
  samePixels(pixelsOf(posterize(row([[127, 128, 0, 255]]), { levels: 2 })), [[0, 255, 0, 255]]));

test('Posterización a 256 niveles es la identidad', () =>
  samePixels(pixelsOf(posterize(row([[3, 141, 254, 255]]), { levels: 256 })), [[3, 141, 254, 255]]));

test('RGB→HSV: rojo, verde, azul y gris', () => {
  const red = rgbToHsv(255, 0, 0);
  const green = rgbToHsv(0, 255, 0);
  const blue = rgbToHsv(0, 0, 255);
  const gray = rgbToHsv(128, 128, 128);
  return red.h === 0 && red.s === 1 && red.v === 1 &&
    green.h === 120 && blue.h === 240 && gray.s === 0;
});

test('RGB→HSV→RGB recupera el color original', () => {
  const colors = [[255, 0, 0], [12, 200, 77], [250, 128, 3], [90, 90, 91], [0, 0, 0], [201, 13, 180]];
  return colors.every(([r, g, b]) => {
    const { h, s, v } = rgbToHsv(r, g, b);
    const back = hsvToRgb(h, s, v);
    return Math.round(back.r) === r && Math.round(back.g) === g && Math.round(back.b) === b;
  });
});

test('Saturación −100 % deja R = G = B = V', () =>
  samePixels(pixelsOf(saturation(row([[200, 100, 50, 255]]), { amount: -100 })), [[200, 200, 200, 255]]));

test('Saturación 0 % es la identidad', () =>
  samePixels(pixelsOf(saturation(row([[200, 100, 50, 255]]), { amount: 0 })), [[200, 100, 50, 255]]));

test('Saturación +100 % de (200,150,100): S 0.5 → 1, resultado (200,100,0)', () =>
  samePixels(pixelsOf(saturation(row([[200, 150, 100, 255]]), { amount: 100 })), [[200, 100, 0, 255]]));

test('Los filtros son puros: no modifican su entrada', () => {
  const input = row([[10, 20, 30, 255]]);
  [grayscale, sepia, invert].forEach((filter) => filter(input, {}));
  brightness(input, { amount: 90 });
  saturation(input, { amount: 50 });
  return samePixels(pixelsOf(input), [[10, 20, 30, 255]]);
});

// --- Pipeline ------------------------------------------------------------------

test('Pipeline: sin operaciones devuelve una copia, no el original', () => {
  const pipeline = new Pipeline();
  pipeline.setSource(row([[1, 2, 3, 255]]));
  const result = pipeline.apply();
  return result !== pipeline.source && samePixels(pixelsOf(result), [[1, 2, 3, 255]]);
});

test('Pipeline: la imagen original nunca se modifica', () => {
  const pipeline = new Pipeline();
  pipeline.setSource(row([[10, 20, 30, 255]]));
  pipeline.addOperation({ type: 'invert', params: {}, fn: invert, stage: OperationStage.PIXEL });
  pipeline.apply();
  return samePixels(pixelsOf(pipeline.source), [[10, 20, 30, 255]]);
});

test('Pipeline: las geométricas se aplican antes aunque se agreguen después', () => {
  const calls = [];
  const spy = (name) => (buffer) => {
    calls.push(name);
    return buffer;
  };
  const pipeline = new Pipeline();
  pipeline.setSource(row([[0, 0, 0, 255]]));
  pipeline.addOperation({ type: 'a', params: {}, fn: spy('color-1'), stage: OperationStage.PIXEL });
  pipeline.addOperation({ type: 'b', params: {}, fn: spy('geometria'), stage: OperationStage.GEOMETRY });
  pipeline.addOperation({ type: 'c', params: {}, fn: spy('color-2'), stage: OperationStage.PIXEL });
  pipeline.apply();
  return calls.join(',') === 'geometria,color-1,color-2';
});

test('Pipeline: el orden de inserción se respeta entre operaciones de color', () => {
  const pixel = [[100, 100, 100, 255]];
  const build = (first, second) => {
    const pipeline = new Pipeline();
    pipeline.setSource(row(pixel));
    pipeline.addOperation({ ...first, stage: OperationStage.PIXEL });
    pipeline.addOperation({ ...second, stage: OperationStage.PIXEL });
    return pixelsOf(pipeline.apply())[0][0];
  };
  const bright = { type: 'brightness', params: { amount: 200 }, fn: brightness };
  const negative = { type: 'invert', params: {}, fn: invert };
  // brillo y luego negativo: 255 − 255 = 0;  negativo y luego brillo: 155 + 200 → 255
  return build(bright, negative) === 0 && build(negative, bright) === 255;
});

test('Pipeline: updateOperation conserva la posición y quitar restituye el original', () => {
  const pipeline = new Pipeline();
  pipeline.setSource(row([[100, 100, 100, 255]]));
  const id = pipeline.addOperation({ type: 'brightness', params: { amount: 10 }, fn: brightness, stage: OperationStage.PIXEL });
  pipeline.addOperation({ type: 'invert', params: {}, fn: invert, stage: OperationStage.PIXEL });
  pipeline.updateOperation(id, { amount: 50 });
  const updated = pixelsOf(pipeline.apply())[0][0] === 105;
  pipeline.clear();
  return updated && pipeline.orderedOperations()[0] === undefined &&
    samePixels(pixelsOf(pipeline.apply()), [[100, 100, 100, 255]]);
});

// --- No destructividad: ida y vuelta ----------------------------------------

/**
 * Buffer de 64×64 con ruido pseudoaleatorio reproducible y alfa variable:
 * 4096 colores distintos, incluidos valores extremos que se acotan.
 *
 * @returns {ImageBuffer}
 */
function noise() {
  const buffer = new ImageBuffer(64, 64);
  let seed = 7;
  for (let i = 0; i < buffer.data.length; i++) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    buffer.data[i] = seed >>> 24;
  }
  return buffer;
}

/**
 * Lleva un parámetro a un valor extremo, recalcula, lo devuelve a su
 * neutro y compara el resultado con la imagen original byte a byte.
 *
 * @param {string} type Tipo de operación.
 * @param {Function} fn Filtro.
 * @param {string} param Nombre del parámetro.
 * @param {number[]} path Valores sucesivos del parámetro; el último es el neutro.
 * @returns {boolean}
 */
function roundTrip(type, fn, param, path) {
  const pipeline = new Pipeline();
  pipeline.setSource(noise());
  const id = pipeline.addOperation({ type, params: { [param]: path[0] }, fn, stage: OperationStage.PIXEL });
  for (const value of path) {
    pipeline.updateOperation(id, { [param]: value });
    pipeline.apply();
  }
  const result = pipeline.apply();
  return result.data.every((value, i) => value === pipeline.source.data[i]);
}

test('Ida y vuelta: brillo +200 → −120 → 0 recupera el original exacto', () =>
  roundTrip('brightness', brightness, 'amount', [200, -120, 0]));

test('Ida y vuelta: contraste +200 → −255 → 0 recupera el original exacto', () =>
  roundTrip('contrast', contrast, 'amount', [200, -255, 0]));

test('Ida y vuelta: saturación +100 → −100 → 0 recupera el original exacto', () =>
  roundTrip('saturation', saturation, 'amount', [100, -100, 0]));

test('Ida y vuelta: posterización 2 → 256 niveles recupera el original exacto', () =>
  roundTrip('posterize', posterize, 'levels', [2, 256]));

test('Ida y vuelta: quitar cinco operaciones encadenadas recupera el original exacto', () => {
  const pipeline = new Pipeline();
  pipeline.setSource(noise());
  const ids = [
    pipeline.addOperation({ type: 'brightness', params: { amount: 180 }, fn: brightness, stage: OperationStage.PIXEL }),
    pipeline.addOperation({ type: 'grayscale', params: { standard: 'average' }, fn: grayscale, stage: OperationStage.PIXEL }),
    pipeline.addOperation({ type: 'sepia', params: {}, fn: sepia, stage: OperationStage.PIXEL }),
    pipeline.addOperation({ type: 'threshold', params: { level: 90 }, fn: threshold, stage: OperationStage.PIXEL }),
    pipeline.addOperation({ type: 'invert', params: {}, fn: invert, stage: OperationStage.PIXEL }),
  ];
  pipeline.apply();
  ids.forEach((id) => pipeline.removeOperation(id));
  const result = pipeline.apply();
  return result.data.every((value, i) => value === pipeline.source.data[i]);
});

// --- Matrices homogéneas -----------------------------------------------------

/**
 * Compara dos matrices con tolerancia de punto flotante.
 *
 * @param {number[]} a
 * @param {number[]} b
 * @returns {boolean}
 */
function sameMatrix(a, b) {
  return a.every((value, i) => Math.abs(value - b[i]) < 1e-9);
}

test('Matriz: I · M = M', () => {
  const m = compose(translate(3, -2), rotate(0.7), scale(2, 0.5));
  return sameMatrix(multiply(identity(), m), m);
});

test('Matriz: M · M⁻¹ = I para una composición con sesgado', () => {
  const m = compose(translate(40, 25), rotate(degreesToRadians(30)), shear(0.4, -0.2), scale(-1.5, 0.8));
  return sameMatrix(multiply(m, invertMatrix(m)), identity());
});

test('Matriz: traslación de (2, 3) por (10, −5) → (12, −2)', () => {
  const { x, y } = applyToPoint(translate(10, -5), 2, 3);
  return x === 12 && y === -2;
});

test('Matriz: rotar 90° lleva (1, 0) a (0, 1): sentido horario con el eje y hacia abajo', () => {
  const { x, y } = applyToPoint(rotate(degreesToRadians(90)), 1, 0);
  return Math.abs(x) < 1e-12 && Math.abs(y - 1) < 1e-12;
});

test('Matriz: compose(A, B) aplica primero B (escalar y luego trasladar)', () => {
  const { x, y } = applyToPoint(compose(translate(10, 0), scale(2, 2)), 1, 1);
  return x === 12 && y === 2;
});

test('Matriz: invertir una matriz singular lanza un error', () => {
  try {
    invertMatrix(scale(0, 1));
    return false;
  } catch (error) {
    return error instanceof RangeError;
  }
});

// --- Transformaciones geométricas --------------------------------------------

/**
 * Imagen de 3×2 con un color distinto por píxel: rojo = 10·x, verde = 10·y.
 *
 * @returns {ImageBuffer}
 */
function grid3x2() {
  const buffer = new ImageBuffer(3, 2);
  for (let y = 0; y < 2; y++) {
    for (let x = 0; x < 3; x++) {
      buffer.setPixel(x, y, 10 * x, 10 * y, 99, 255);
    }
  }
  return buffer;
}

test('Transformación identidad: copia exacta con ambos métodos (en píxeles con A = 0 solo importa el alfa)', () => {
  const source = noise();
  return [Interpolation.NEAREST, Interpolation.BILINEAR].every((method) => {
    const result = applyAffine(source, identity(), method);
    const s = source.data;
    const r = result.data;
    for (let i = 0; i < s.length; i += 4) {
      // El color de un píxel totalmente transparente no es visible: el muestreo premultiplicado lo deja en 0
      const colorMatches = s[i + 3] === 0 || (r[i] === s[i] && r[i + 1] === s[i + 1] && r[i + 2] === s[i + 2]);
      if (!colorMatches || r[i + 3] !== s[i + 3]) {
        return false;
      }
    }
    return result.width === source.width && result.height === source.height;
  });
});

test('isIdentityTransform: 360° y valores por omisión son identidad; 1° no', () =>
  isIdentityTransform(IDENTITY_TRANSFORM) &&
  isIdentityTransform({ ...IDENTITY_TRANSFORM, rotation: 360 }) &&
  !isIdentityTransform({ ...IDENTITY_TRANSFORM, rotation: 1 }));

test('Rotación 90°: 3×2 → 2×3 y destino(x, y) = origen(y, alto − 1 − x), ambos métodos', () => {
  const source = grid3x2();
  return [Interpolation.NEAREST, Interpolation.BILINEAR].every((interpolation) => {
    const result = transformBuffer(source, { ...IDENTITY_TRANSFORM, rotation: 90, interpolation });
    if (result.width !== 2 || result.height !== 3) {
      return false;
    }
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < 2; x++) {
        const got = result.getPixel(x, y);
        const expected = source.getPixel(y, 1 - x);
        if (got.r !== expected.r || got.g !== expected.g || got.a !== 255) {
          return false;
        }
      }
    }
    return true;
  });
});

test('Reflexión horizontal: destino(x, y) = origen(ancho − 1 − x, y)', () => {
  const source = grid3x2();
  const result = transformBuffer(source, { ...IDENTITY_TRANSFORM, flipX: true, interpolation: Interpolation.NEAREST });
  return result.getPixel(0, 0).r === 20 && result.getPixel(2, 1).r === 0 && result.getPixel(2, 1).g === 10;
});

test('Rectángulo contenedor de 100×50 rotado 30°: ⌈100·cos30 + 50·sin30⌉ × ⌈100·sin30 + 50·cos30⌉ = 112 × 94', () => {
  const box = boundingBox(buildTransformMatrix(100, 50, { ...IDENTITY_TRANSFORM, rotation: 30 }), 100, 50);
  return box.width === 112 && box.height === 94;
});

test('Sesgado X 0.5 de 100×50: ancho 100 + 0.5·50 = 125, alto 50', () => {
  const box = boundingBox(buildTransformMatrix(100, 50, { ...IDENTITY_TRANSFORM, shearX: 0.5 }), 100, 50);
  return box.width === 125 && box.height === 50;
});

test('Escala 2× con vecino más cercano replica cada píxel en un bloque 2×2', () => {
  const source = row([[10, 0, 0, 255], [200, 0, 0, 255]]);
  const result = transformBuffer(source, { ...IDENTITY_TRANSFORM, scaleX: 2, scaleY: 2, interpolation: Interpolation.NEAREST });
  const reds = pixelsOf(result).map((pixel) => pixel[0]);
  return result.width === 4 && result.height === 2 && reds.join() === '10,10,200,200,10,10,200,200';
});

test('Bilineal: a medio camino entre 0 y 200 da 100', () => {
  const source = row([[0, 0, 0, 255], [200, 0, 0, 255]]);
  const target = new Uint8ClampedArray(4);
  sampleBilinear(source, 0.5, 0, target, 0);
  return target[0] === 100 && target[3] === 255;
});

test('Bilineal con alfa premultiplicado: un vecino transparente no oscurece el color', () => {
  const source = row([[255, 0, 0, 255], [0, 0, 0, 0]]);
  const target = new Uint8ClampedArray(4);
  sampleBilinear(source, 0.5, 0, target, 0);
  // Sin premultiplicar daría R = 128 (rojo oscurecido); premultiplicado conserva R = 255
  return target[0] === 255 && target[3] === 128;
});

test('Las esquinas que quedan fuera de la imagen rotada son transparentes', () => {
  const result = transformBuffer(noise(), { ...IDENTITY_TRANSFORM, rotation: 45 });
  return result.getPixel(0, 0).a === 0 && result.getPixel(result.width - 1, result.height - 1).a === 0;
});

test('Un resultado mayor al máximo permitido lanza un error en lugar de agotar la memoria', () => {
  const side = Math.ceil(Math.sqrt(MAX_OUTPUT_PIXELS)) + 1;
  try {
    applyAffine(new ImageBuffer(1, 1), scale(side, side));
    return false;
  } catch (error) {
    return error instanceof RangeError;
  }
});

// --- Recorte -----------------------------------------------------------------

test('Recorte: copia exacta de la región (1, 0, 2×2) de una imagen 3×2', () => {
  const result = cropBuffer(grid3x2(), { x: 1, y: 0, width: 2, height: 2 });
  return result.width === 2 && result.height === 2 &&
    result.getPixel(0, 0).r === 10 && result.getPixel(1, 1).r === 20 && result.getPixel(1, 1).g === 10;
});

test('Recorte: un rectángulo que se sale se ajusta a los bordes; uno fuera da null', () => {
  const clamped = clampCropRect({ x: -5, y: 1, width: 10, height: 10 }, 3, 2);
  return clamped.x === 0 && clamped.y === 1 && clamped.width === 3 && clamped.height === 1 &&
    clampCropRect({ x: 5, y: 5, width: 2, height: 2 }, 3, 2) === null;
});

test('Pipeline: el recorte se aplica antes que la transformación aunque se agregue después', () => {
  const pipeline = new Pipeline();
  pipeline.setSource(grid3x2());
  pipeline.addOperation({
    type: 'transform', params: { ...IDENTITY_TRANSFORM, rotation: 90 }, fn: transformBuffer, stage: OperationStage.GEOMETRY,
  });
  pipeline.addOperation({
    type: 'crop', params: { x: 0, y: 0, width: 3, height: 1 }, fn: cropBuffer, stage: OperationStage.CROP,
  });
  // Recortar la primera fila (3×1) y luego rotar 90° da 1×3
  const result = pipeline.apply();
  return result.width === 1 && result.height === 3;
});

test('Pipeline: excludeStages omite el recorte y la transformación', () => {
  const pipeline = new Pipeline();
  pipeline.setSource(grid3x2());
  pipeline.addOperation({
    type: 'crop', params: { x: 0, y: 0, width: 1, height: 1 }, fn: cropBuffer, stage: OperationStage.CROP,
  });
  pipeline.addOperation({ type: 'invert', params: {}, fn: invert, stage: OperationStage.PIXEL });
  const result = pipeline.apply({ excludeStages: [OperationStage.CROP, OperationStage.GEOMETRY] });
  return result.width === 3 && result.height === 2 && result.getPixel(0, 0).b === 255 - 99;
});

// --- Primitivas: líneas ------------------------------------------------------

/**
 * Rasteriza un segmento y devuelve la lista de píxeles en orden.
 *
 * @param {Function} algorithm bresenhamLine o ddaLine.
 * @param {number[]} segment [x0, y0, x1, y1].
 * @returns {Array<[number, number]>}
 */
function rasterize(algorithm, [x0, y0, x1, y1]) {
  const points = [];
  algorithm(x0, y0, x1, y1, (x, y) => points.push([x, y]));
  return points;
}

/** Un segmento por octante, más horizontal, vertical, diagonal y punto. */
const SEGMENTS = [
  [0, 0, 9, 4], [0, 0, 4, 9], [0, 0, -4, 9], [0, 0, -9, 4],
  [0, 0, -9, -4], [0, 0, -4, -9], [0, 0, 4, -9], [0, 0, 9, -4],
  [2, 3, 12, 3], [5, 1, 5, -6], [0, 0, 6, 6], [7, 7, 7, 7],
];

/**
 * Propiedades que debe cumplir un rasterizado correcto del segmento:
 * max(dx, dy) + 1 píxeles, extremos exactos, vecinos consecutivos a lo
 * sumo a un paso en cada eje (conectividad 8) y ningún píxel a más de ½
 * de la recta ideal medido sobre el eje menor.
 *
 * @param {Array<[number, number]>} points
 * @param {number[]} segment
 * @returns {boolean}
 */
function isGoodLine(points, [x0, y0, x1, y1]) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const major = Math.max(Math.abs(dx), Math.abs(dy));
  if (points.length !== major + 1) {
    return false;
  }
  const [first, last] = [points[0], points[points.length - 1]];
  if (first[0] !== x0 || first[1] !== y0 || last[0] !== x1 || last[1] !== y1) {
    return false;
  }
  return points.every(([x, y], i) => {
    if (i > 0) {
      const [px, py] = points[i - 1];
      if (Math.abs(x - px) > 1 || Math.abs(y - py) > 1) {
        return false;
      }
    }
    if (major === 0) {
      return true;
    }
    // Desviación sobre el eje menor respecto a la recta ideal
    return Math.abs(dx) >= Math.abs(dy)
      ? Math.abs(y - (y0 + (dy * (x - x0)) / dx)) <= 0.5 + 1e-9
      : Math.abs(x - (x0 + (dx * (y - y0)) / dy)) <= 0.5 + 1e-9;
  });
}

test('Bresenham: en los 8 octantes pinta max(dx, dy) + 1 píxeles conectados, a ≤ ½ de la recta', () =>
  SEGMENTS.every((segment) => isGoodLine(rasterize(bresenhamLine, segment), segment)));

test('DDA: cumple las mismas propiedades en los 8 octantes', () =>
  SEGMENTS.every((segment) => isGoodLine(rasterize(ddaLine, segment), segment)));

test('Bresenham: la diagonal (0,0)–(4,4) es exactamente (i, i)', () =>
  rasterize(bresenhamLine, [0, 0, 4, 4]).every(([x, y], i) => x === i && y === i));

test('Bresenham: el índice de paso va de 0 a max(dx, dy)', () => {
  const steps = [];
  bresenhamLine(0, 0, 9, 4, (x, y, step) => steps.push(step));
  return steps.join() === '0,1,2,3,4,5,6,7,8,9';
});

// --- Primitivas: círculos ----------------------------------------------------

test('Punto medio: radio 0 pinta solo el centro', () => {
  const points = new Set();
  midpointCircle(3, 4, 0, (x, y) => points.add(`${x},${y}`));
  return points.size === 1 && points.has('3,4');
});

test('Punto medio: cada punto cumple |x² + y² − r²| ≤ r y el conjunto tiene simetría de 8 octantes', () =>
  [1, 5, 12, 40].every((r) => {
    const points = new Set();
    midpointCircle(0, 0, r, (x, y) => points.add(`${x},${y}`));
    return [...points].every((key) => {
      const [x, y] = key.split(',').map(Number);
      return Math.abs(x * x + y * y - r * r) <= r &&
        [[-x, y], [x, -y], [y, x], [-y, -x]].every(([sx, sy]) => points.has(`${sx},${sy}`));
    });
  }));

test('Punto medio: la circunferencia es cerrada (cada punto tiene 2 vecinos a un paso)', () => {
  const r = 20;
  const points = new Set();
  midpointCircle(0, 0, r, (x, y) => points.add(`${x},${y}`));
  return [...points].every((key) => {
    const [x, y] = key.split(',').map(Number);
    let neighbors = 0;
    for (let ny = -1; ny <= 1; ny++) {
      for (let nx = -1; nx <= 1; nx++) {
        if ((nx || ny) && points.has(`${x + nx},${y + ny}`)) {
          neighbors++;
        }
      }
    }
    return neighbors >= 2;
  });
});

test('Círculo relleno: cubre todo x² + y² < r² − r y nada más allá de r² + r', () => {
  const r = 15;
  const covered = new Set();
  midpointDisc(0, 0, r, (xStart, xEnd, y) => {
    for (let x = xStart; x <= xEnd; x++) {
      covered.add(`${x},${y}`);
    }
  });
  for (let y = -r - 1; y <= r + 1; y++) {
    for (let x = -r - 1; x <= r + 1; x++) {
      const d = x * x + y * y;
      const inside = covered.has(`${x},${y}`);
      if ((d < r * r - r && !inside) || (d > r * r + r && inside)) {
        return false;
      }
    }
  }
  return true;
});

// --- Primitivas: recorte de Cohen-Sutherland ---------------------------------

const WINDOW = { xMin: 0, yMin: 0, xMax: 10, yMax: 10 };

test('Cohen-Sutherland: códigos de las 9 regiones', () =>
  outCode(5, 5, WINDOW) === OutCode.INSIDE &&
  outCode(-1, 5, WINDOW) === OutCode.LEFT &&
  outCode(11, 5, WINDOW) === OutCode.RIGHT &&
  outCode(5, -1, WINDOW) === OutCode.TOP &&
  outCode(5, 11, WINDOW) === OutCode.BOTTOM &&
  outCode(-1, -1, WINDOW) === (OutCode.LEFT | OutCode.TOP) &&
  outCode(11, -1, WINDOW) === (OutCode.RIGHT | OutCode.TOP) &&
  outCode(-1, 11, WINDOW) === (OutCode.LEFT | OutCode.BOTTOM) &&
  outCode(11, 11, WINDOW) === (OutCode.RIGHT | OutCode.BOTTOM));

test('Cohen-Sutherland: aceptación trivial devuelve el segmento intacto', () => {
  const clipped = clipLine(1, 2, 8, 9, WINDOW);
  return clipped.x0 === 1 && clipped.y0 === 2 && clipped.x1 === 8 && clipped.y1 === 9;
});

test('Cohen-Sutherland: rechazo trivial (ambos extremos a la izquierda)', () =>
  clipLine(-5, 1, -1, 9, WINDOW) === null);

test('Cohen-Sutherland: recta horizontal que atraviesa (−10, 5)–(20, 5) → (0, 5)–(10, 5)', () => {
  const clipped = clipLine(-10, 5, 20, 5, WINDOW);
  return clipped.x0 === 0 && clipped.y0 === 5 && clipped.x1 === 10 && clipped.y1 === 5;
});

test('Cohen-Sutherland: diagonal (−5, −5)–(15, 15) → (0, 0)–(10, 10)', () => {
  const clipped = clipLine(-5, -5, 15, 15, WINDOW);
  return clipped.x0 === 0 && clipped.y0 === 0 && clipped.x1 === 10 && clipped.y1 === 10;
});

test('Cohen-Sutherland: rechazo no trivial (códigos sin bit común, segmento fuera)', () =>
  // (−5, 3) está a la izquierda y (3, −5) arriba: no se rechaza de inmediato,
  // pero tras cortar contra los lados queda claro que pasa por fuera de la esquina
  clipLine(-5, 3, 3, -5, WINDOW) === null);

test('Cohen-Sutherland: un segmento de 2·10⁶ px se reduce al tramo visible', () => {
  const clipped = clipLine(-1e6, 4, 1e6, 6, WINDOW);
  return clipped !== null && clipped.x0 === 0 && clipped.x1 === 10 &&
    Math.abs(clipped.y0 - 5) < 1e-3 && Math.abs(clipped.y1 - 5) < 1e-3;
});

// --- Convolución ---------------------------------------------------------------

/**
 * Imagen de grises de una fila o más a partir de una matriz de valores.
 *
 * @param {number[][]} rows Valores de gris por fila.
 * @returns {ImageBuffer}
 */
function grayImage(rows) {
  const buffer = new ImageBuffer(rows[0].length, rows.length);
  rows.forEach((values, y) => values.forEach((v, x) => buffer.setPixel(x, y, v, v, v, 255)));
  return buffer;
}

const IDENTITY_KERNEL = { size: 3, weights: [0, 0, 0, 0, 1, 0, 0, 0, 0] };

test('Convolución: el kernel identidad reproduce la imagen exacta', () => {
  const source = noise();
  const result = convolve(source, IDENTITY_KERNEL);
  return result.data.every((value, i) => value === source.data[i]);
});

test('Convolución: caja 3×3 sobre un píxel de 255 lo reparte en 255/9 = 28.3 → 28', () => {
  const result = applyKernel(grayImage([[0, 0, 0], [0, 255, 0], [0, 0, 0]]), { kernel: 'box3' });
  return [0, 1, 2].every((y) => [0, 1, 2].every((x) => result.getPixel(x, y).r === 28));
});

test('Convolución: borde por extensión. Caja 3×3 en el extremo de [0, 0, 90] → (0 + 90 + 90)·3 / 9 = 60', () =>
  applyKernel(grayImage([[0, 0, 90]]), { kernel: 'box3' }).getPixel(2, 0).r === 60);

test('Convolución: una imagen constante no cambia con un kernel de promedio (el divisor es la suma)', () => {
  const result = applyKernel(grayImage([[77, 77, 77], [77, 77, 77]]), { kernel: 'gaussian3' });
  return pixelsOf(result).every((pixel) => pixel[0] === 77);
});

test('Convolución: el laplaciano de una imagen constante da 0, más el sesgo 128', () =>
  pixelsOf(applyKernel(grayImage([[40, 40, 40], [40, 40, 40]]), { kernel: 'laplacian' })).every((p) => p[0] === 128));

test('Convolución: lee de la entrada y no del resultado parcial (la entrada queda intacta)', () => {
  // Si escribiera sobre su propia entrada, el segundo píxel vería el primero ya filtrado
  const source = grayImage([[90, 0, 0, 0]]);
  const result = convolve(source, { size: 3, weights: [0, 0, 0, 1, 0, 0, 0, 0, 0], divisor: 1 });
  return pixelsOf(source).map((p) => p[0]).join() === '90,0,0,0' &&
    pixelsOf(result).map((p) => p[0]).join() === '90,90,0,0';
});

test('Convolución: el canal alfa se copia sin convolucionar', () => {
  const source = row([[255, 0, 0, 10], [0, 255, 0, 200], [0, 0, 255, 90]]);
  const result = applyKernel(source, { kernel: 'box3' });
  return pixelsOf(result).map((p) => p[3]).join() === '10,200,90';
});

test('Convolución: un kernel de lado par se rechaza', () => {
  try {
    convolve(noise(), { size: 2, weights: [1, 1, 1, 1] });
    return false;
  } catch (error) {
    return error instanceof RangeError;
  }
});

test('Gaussiano σ = 1: pesos simétricos que suman 1, con centro 0.1621 en 5×5', () => {
  const kernel = gaussianKernel(1, 2);
  const sum = kernel.weights.reduce((a, b) => a + b, 0);
  const center = kernel.weights[12];
  return kernel.size === 5 && Math.abs(sum - 1) < 1e-12 && Math.abs(center - 0.1621) < 1e-4 &&
    kernel.weights[0] === kernel.weights[24] && kernel.weights[2] === kernel.weights[10];
});

test('Gaussiano: el kernel 2D es el producto exterior del 1D (separabilidad)', () => {
  const kernel = gaussianKernel(1.5, 3);
  const g = gaussianWeights1D(1.5, 3);
  return kernel.weights.every((weight, k) => Math.abs(weight - g[Math.floor(k / 7)] * g[k % 7]) < 1e-12);
});

test('Gaussiano: la convolución separable coincide con la 2D genérica (±1 por redondeo)', () => {
  const source = noise();
  const generic = convolve(source, gaussianKernel(1.5, 3));
  const weights = gaussianWeights1D(1.5, 3);
  const separable = convolveSeparable(source, weights, weights);
  return generic.data.every((value, i) => Math.abs(value - separable.data[i]) <= 1);
});

test('Gaussiano: el 5×5 del catálogo y gaussianBlur (σ = 2.5) dejan intacta una imagen constante', () => {
  const flat = grayImage([[90, 90, 90, 90], [90, 90, 90, 90], [90, 90, 90, 90]]);
  return [convolve(flat, KERNELS.gaussian5), gaussianBlur(flat, { sigma: 2.5 })]
    .every((result) => pixelsOf(result).every((pixel) => pixel[0] === 90 && pixel[3] === 255));
});

test('Sobel: escalón vertical 0 | 255 da Gx = 4·255 = 1020 en el borde y 0 en zonas planas', () => {
  const step = grayImage([[0, 0, 255, 255], [0, 0, 255, 255], [0, 0, 255, 255]]);
  const { gx, gy } = sobelGradient(step);
  const at = (x, y) => y * 4 + x;
  return gx[at(1, 1)] === 1020 && gx[at(2, 1)] === 1020 && gx[at(0, 1)] === 0 && gy[at(1, 1)] === 0;
});

test('Sobel magnitud: borde blanco (acotado a 255) y zona plana negra', () => {
  const step = grayImage([[0, 0, 0, 255, 255, 255]]);
  const result = sobel(step, { mode: SobelMode.MAGNITUDE });
  return result.getPixel(2, 0).r === 255 && result.getPixel(0, 0).r === 0 && result.getPixel(5, 0).r === 0;
});

test('Sobel dirección: gradiente hacia +x (θ = 0°) se pinta rojo; hacia +y (θ = 90°) verde-amarillo', () => {
  const horizontal = sobel(grayImage([[0, 0, 255, 255]]), { mode: SobelMode.DIRECTION }).getPixel(1, 0);
  const vertical = sobel(grayImage([[0], [0], [255], [255]]), { mode: SobelMode.DIRECTION }).getPixel(0, 1);
  // H = 90°: (C, X, 0) con X = C → amarillo-verde en el límite de los sectores 1 y 2: (127, 255, 0) aprox.
  return horizontal.r === 255 && horizontal.g === 0 && horizontal.b === 0 &&
    vertical.g === 255 && vertical.b === 0 && vertical.r < 255;
});

// --- Previsualización reducida ---------------------------------------------

test('Reducción por áreas: un bloque 2×2 de (0, 100, 200, 255) promedia exactamente', () => {
  const source = grayImage([[0, 100], [200, 255]]);
  const reduced = downsampleBox(source, 2);
  return reduced.width === 1 && reduced.height === 1 && reduced.getPixel(0, 0).r === 139;
});

test('Reducción por áreas: dimensiones ⌈W/f⌉ × ⌈H/f⌉ con bloques de borde incompletos', () => {
  const reduced = downsampleBox(noise(), 5);
  return reduced.width === 13 && reduced.height === 13;
});

test('Reducción por áreas: los píxeles transparentes no oscurecen el promedio', () => {
  const reduced = downsampleBox(row([[200, 0, 0, 255], [0, 0, 0, 0]]), 2);
  const pixel = reduced.getPixel(0, 0);
  return pixel.r === 200 && pixel.a === 128;
});

test('Recorte con contexto de escala ½: el rectángulo (10, 20, 30, 40) se aplica como (5, 10, 15, 20)', () => {
  const result = cropBuffer(noise(), { x: 10, y: 20, width: 30, height: 40 }, { scale: 0.5 });
  return result.width === 15 && result.height === 20;
});

test('Pipeline: apply con fuente reducida pasa la escala a las operaciones', () => {
  const pipeline = new Pipeline();
  pipeline.setSource(noise());
  pipeline.addOperation({ type: 'crop', params: { x: 0, y: 0, width: 32, height: 16 }, fn: cropBuffer, stage: OperationStage.CROP });
  const full = pipeline.apply();
  const preview = pipeline.apply({ source: downsampleBox(pipeline.source, 4), scale: 1 / 4 });
  return full.width === 32 && full.height === 16 && preview.width === 8 && preview.height === 4;
});

// --- Composición de capas ------------------------------------------------------

test('Over: rojo con α ½ sobre azul opaco → (128, 0, 128), opaco', () => {
  const target = new Uint8ClampedArray([0, 0, 255, 255]);
  blendOver(target, 0, 255, 0, 0, 0.5);
  return [...target].join() === '128,0,128,255';
});

test('Over sobre un destino transparente conserva el color y toma el alfa de la fuente', () => {
  const target = new Uint8ClampedArray([0, 0, 0, 0]);
  blendOver(target, 0, 255, 0, 0, 0.5);
  return [...target].join() === '255,0,0,128';
});

test('Aditiva: (100, 100, 100) + 0.5·(100, 0, 0) → (150, 100, 100); acota en 255', () => {
  const target = new Uint8ClampedArray([100, 100, 100, 255, 200, 200, 200, 255]);
  blendAdditive(target, 0, 100, 0, 0, 0.5);
  blendAdditive(target, 4, 255, 255, 255, 1);
  return [...target].join() === '150,100,100,255,255,255,255,255';
});

test('Aplanar: una capa transparente no cambia la base; una aditiva suma su luz', () => {
  const base = row([[10, 20, 30, 255], [10, 20, 30, 255]]);
  const layer = row([[0, 0, 0, 0], [40, 40, 40, 255]]);
  const over = flattenLayers(base, layer, BlendMode.OVER);
  const added = flattenLayers(base, layer, BlendMode.ADDITIVE);
  return samePixels(pixelsOf(over), [[10, 20, 30, 255], [40, 40, 40, 255]]) &&
    samePixels(pixelsOf(added), [[10, 20, 30, 255], [50, 60, 70, 255]]);
});

test('Aplanar sobre blanco: transparente → blanco; negro con α 128/255 → 255·127/255 = 127', () => {
  const result = flattenOnto(row([[0, 0, 0, 0], [0, 0, 0, 128]]), [255, 255, 255]);
  return samePixels(pixelsOf(result), [[255, 255, 255, 255], [127, 127, 127, 255]]);
});

// --- Sistema de partículas -----------------------------------------------------

/** Preajuste mínimo para pruebas: sin emisión propia, aceleración constante. */
const TEST_PRESET = {
  blend: BlendMode.OVER,
  rays: 0,
  rate: () => 100,
  spawn(particle) {
    particle.life = 1;
    particle.maxLife = 1;
    particle.size = 1;
    particle.x = 5;
    particle.y = 5;
  },
  accelerate(particle, out) {
    out.x = particle.ax;
    out.y = particle.ay;
  },
  opacity: linearFade,
  intensity: () => 1,
};

/**
 * Sistema con el preajuste de prueba y área de 100 × 100.
 *
 * @param {object} [options] Opciones del constructor.
 * @returns {ParticleSystem}
 */
function testSystem(options) {
  const system = new ParticleSystem(options);
  system.preset = TEST_PRESET;
  system.setBounds(100, 100);
  return system;
}

test('Euler semi-implícito: con a = 10 y dt = 0.1, v = 1 y y = 0.1 (el explícito daría y = 0)', () => {
  const system = testSystem();
  const particle = new Particle();
  Object.assign(particle, { x: 50, y: 0, ay: 10, life: 1, maxLife: 1, baseAlpha: 1 });
  system.particles.push(particle);
  system.update(0.1);
  return Math.abs(particle.vy - 1) < 1e-12 && Math.abs(particle.y - 0.1) < 1e-12;
});

test('Ciclo de vida: α = vida / vidaMáxima y la partícula muere al agotarse', () => {
  const system = testSystem();
  system.emit(0.01);
  const [particle] = system.particles;
  particle.baseAlpha = 1;
  system.update(0.25);
  const fading = Math.abs(particle.alpha - 0.75) < 1e-12;
  system.update(0.8);
  return fading && system.count === 0 && system.pool.includes(particle);
});

test('Emisión con acarreo: a 100/s, tres pasos de 4 ms emiten 0, 0 y 1; 0.25 s emite 25', () => {
  const system = testSystem();
  const counts = [system.emit(0.004), system.emit(0.004), system.emit(0.004)];
  system.clear();
  return counts.join() === '0,0,1' && system.emit(0.25) === 25;
});

test('Límite de partículas vivas: nunca se excede el máximo', () => {
  const system = testSystem({ maxParticles: 10 });
  system.emit(1);
  system.emit(1);
  return system.count === 10;
});

test('Depósito: una partícula muerta se reutiliza en la siguiente emisión', () => {
  const system = testSystem();
  system.emit(0.01);
  const [first] = system.particles;
  system.update(2);
  system.emit(0.01);
  return system.particles[0] === first;
});

test('Las partículas que salen de la imagen se retiran', () => {
  const system = testSystem();
  const particle = new Particle();
  Object.assign(particle, { x: 50, y: 50, vx: 10000, life: 10, maxLife: 10, size: 1 });
  system.particles.push(particle);
  system.update(0.1);
  return system.count === 0;
});

test('Nieve: nace sobre el borde superior, dentro del ancho, y cae', () => {
  let seed = 3;
  const random = () => {
    seed = (seed * 1103515245 + 12345) >>> 0;
    return seed / 2 ** 32;
  };
  const system = new ParticleSystem({ random });
  system.configure('snow');
  system.setBounds(800, 600);
  system.emit(1);
  return system.count > 0 && system.particles.every((p) =>
    p.y < 0 && p.x >= 0 && p.x <= 800 && p.vy > 0 && p.color.join() === '255,255,255');
});

test('Dibujo: un disco de radio 3 en (10, 10) cubre su centro y nada a más de 3 px', () => {
  const system = testSystem();
  system.preset = { ...TEST_PRESET, intensity: (distance, radius) => (distance <= radius ? 1 : 0) };
  const particle = new Particle();
  Object.assign(particle, { x: 10, y: 10, size: 3, life: 1, maxLife: 1, alpha: 1 });
  system.particles.push(particle);
  const target = new ImageBuffer(30, 30);
  system.render(target);
  let farthest = 0;
  for (let y = 0; y < 30; y++) {
    for (let x = 0; x < 30; x++) {
      if (target.getPixel(x, y).a > 0) {
        farthest = Math.max(farthest, Math.hypot(x + 0.5 - 10, y + 0.5 - 10));
      }
    }
  }
  return target.getPixel(9, 9).a === 255 && farthest <= 3;
});

test('Dibujo aditivo: ninguna fila del disco se compone dos veces', () => {
  const system = new ParticleSystem();
  system.preset = { ...TEST_PRESET, blend: BlendMode.ADDITIVE, intensity: (d, r) => (d <= r ? 1 : 0) };
  const particle = new Particle();
  Object.assign(particle, { x: 20, y: 20, size: 12, life: 1, maxLife: 1, alpha: 0.1, color: [255, 255, 255] });
  system.particles.push(particle);
  const target = new ImageBuffer(40, 40);
  system.render(target);
  const values = new Set();
  for (let i = 0; i < target.data.length; i += 4) {
    if (target.data[i + 3] > 0) {
      values.add(target.data[i]);
    }
  }
  // 255 · 0.1 = 25.5 → 26 en todos los píxeles cubiertos; una fila repetida daría 52
  return values.size === 1 && values.has(26);
});

test('Dibujo a escala: el mismo estado se dibuja a la mitad de resolución en la mitad de posición', () => {
  const system = testSystem();
  const particle = new Particle();
  Object.assign(particle, { x: 40, y: 20, size: 2, life: 1, maxLife: 1, alpha: 1 });
  system.particles.push(particle);
  const half = new ImageBuffer(50, 50);
  system.render(half, 0.5);
  return half.getPixel(20, 10).a === 255 && half.getPixel(40, 20).a === 0;
});

test('Los tres preajustes definen todas las funciones del contrato', () =>
  Object.values(PRESETS).every((preset) =>
    ['rate', 'spawn', 'accelerate', 'opacity', 'intensity'].every((key) => typeof preset[key] === 'function') &&
    Object.values(BlendMode).includes(preset.blend) && preset.prewarmSeconds > 0));

test('Las partículas vivas no dependen de la resolución: 800×600 y 4000×3000 dan la misma cantidad (±3 %)', () => {
  const countAt = (width, height, key) => {
    let seed = 11;
    const random = () => {
      seed = (seed * 1103515245 + 12345) >>> 0;
      return seed / 2 ** 32;
    };
    const system = new ParticleSystem({ random });
    system.configure(key);
    system.setBounds(width, height);
    system.prewarm();
    return system.count;
  };
  return ['snow', 'sparkles', 'bokeh'].every((key) => {
    const small = countAt(800, 600, key);
    const large = countAt(4000, 3000, key);
    return small > 0 && Math.abs(small - large) <= Math.ceil(0.03 * small);
  });
});

test('Precalentamiento: la nieve aparece ya repartida por toda la altura de la imagen', () => {
  const system = new ParticleSystem();
  system.configure('snow');
  system.setBounds(800, 600);
  system.prewarm();
  const lowest = Math.max(...system.particles.map((p) => p.y));
  return system.count > 100 && lowest > 450;
});

// --- Iluminación -----------------------------------------------------------------

/**
 * Rampa horizontal de grises: valor 10·x en la columna x.
 *
 * @param {number} width
 * @param {number} height
 * @param {number} [step=10] Incremento por columna.
 * @returns {ImageBuffer}
 */
function ramp(width, height, step = 10) {
  return grayImage(Array.from({ length: height }, () => Array.from({ length: width }, (_, x) => step * x)));
}

test('Normales: una imagen plana tiene N = (0, 0, 1) en todos los píxeles', () => {
  const { nx, ny, nz } = computeNormals(grayImage([[90, 90, 90], [90, 90, 90]]), 5);
  return nx.every((v) => v === 0) && ny.every((v) => Math.abs(v) === 0) && nz.every((v) => v === 1);
});

test('Normales de una rampa h = 10x/255: dx = 8·(10/255), N = normalizar(−0.3137, 0, 1) → nx = −0.2993', () => {
  const { nx, ny, nz, width } = computeNormals(ramp(8, 5), 1);
  const p = 2 * width + 4;
  return Math.abs(nx[p] + 0.2993) < 1e-3 && Math.abs(ny[p]) < 1e-6 && Math.abs(nz[p] - 0.9542) < 1e-3;
});

test('Normales en caché: misma entrada y fuerza devuelve el mismo objeto; otra fuerza recalcula', () => {
  const image = ramp(6, 4);
  const first = computeNormals(image, 2);
  return computeNormals(image, 2) === first && computeNormals(image, 3) !== first;
});

test('Phong: luz sobre la normal da difuso 1 y especular 1 en ambos modelos', () => {
  const terms = { diffuse: 0, specular: 0 };
  lightingTerms(0, 0, 1, 0, 0, 5, 10, ShadingModel.PHONG, terms);
  const phong = { ...terms };
  lightingTerms(0, 0, 1, 0, 0, 5, 10, ShadingModel.BLINN_PHONG, terms);
  return phong.diffuse === 1 && phong.specular === 1 && terms.diffuse === 1 && terms.specular === 1;
});

test('Luz a 60°: difuso cos 60° = 0.5; especular Phong (n = 1) = R·V = 0.5; Blinn-Phong = N·H = cos 30° = 0.866', () => {
  const terms = { diffuse: 0, specular: 0 };
  const [lx, lz] = [Math.sin(Math.PI / 3), Math.cos(Math.PI / 3)];
  lightingTerms(0, 0, 1, lx, 0, lz, 1, ShadingModel.PHONG, terms);
  const phong = { ...terms };
  lightingTerms(0, 0, 1, lx, 0, lz, 1, ShadingModel.BLINN_PHONG, terms);
  return Math.abs(phong.diffuse - 0.5) < 1e-12 && Math.abs(phong.specular - 0.5) < 1e-12 &&
    Math.abs(terms.specular - Math.cos(Math.PI / 6)) < 1e-12;
});

test('Luz detrás de la superficie: sin difuso ni especular', () => {
  const terms = { diffuse: 1, specular: 1 };
  lightingTerms(0, 0, 1, 1, 0, -1, 8, ShadingModel.PHONG, terms);
  return terms.diffuse === 0 && terms.specular === 0;
});

test('Sombreado: con ka = 1, kd = 0 y ks = 0 la imagen no cambia (C′ = C·ka)', () => {
  const source = noise();
  const result = shade(source, { ...DEFAULT_LIGHTING, ambient: 1, diffuse: 0, specular: 0 });
  return result.data.every((value, i) => value === source.data[i]);
});

test('Sombreado difuso: el píxel bajo la luz es más claro que una esquina lejana', () => {
  const flat = grayImage(Array.from({ length: 21 }, () => new Array(21).fill(200)));
  const result = shade(flat, { ...DEFAULT_LIGHTING, lightX: 0.5, lightY: 0.5, lightZ: 0.2, ambient: 0, diffuse: 1, specular: 0 });
  return result.getPixel(10, 10).r === 200 && result.getPixel(0, 0).r < 100;
});

test('Mapa de normales: una superficie plana se codifica como (128, 128, 255)', () => {
  const result = shade(grayImage([[50, 50], [50, 50]]), { ...DEFAULT_LIGHTING, model: ShadingModel.NORMALS });
  return pixelsOf(result).every((pixel) => pixel.slice(0, 3).join() === '128,128,255');
});

test('Vista previa: a la mitad de resolución con escala ½ la rampa da las mismas normales', () => {
  const full = computeNormals(ramp(16, 8, 10), 1);
  const half = computeNormals(ramp(8, 4, 20), 1 * 0.5);
  return Math.abs(full.nx[3 * 16 + 8] - half.nx[1 * 8 + 4]) < 1e-6;
});

// --- Curvas paramétricas y curva de tono ---------------------------------------

test('Hermite: h00(0) = 1, h01(1) = 1 y h00 + h01 = 1 para todo t', () => {
  const [a00, a10, a01, a11] = hermiteBasis(0);
  const [b00, b10, b01, b11] = hermiteBasis(1);
  const partition = [0.1, 0.37, 0.5, 0.8].every((t) => {
    const [h00, , h01] = hermiteBasis(t);
    return Math.abs(h00 + h01 - 1) < 1e-12;
  });
  return a00 === 1 && a10 === 0 && a01 === 0 && a11 === 0 && b00 === 0 && b10 === 0 && b01 === 1 && b11 === 0 && partition;
});

test('Hermite: la derivada en t = 0 es la tangente m0 (diferencia finita)', () => {
  const h = 1e-6;
  const slope = (hermite(2, 7, 3, -1, h) - hermite(2, 7, 3, -1, 0)) / h;
  return Math.abs(slope - 3) < 1e-4;
});

const CONTROL = [[0, 0], [64, 100], [128, 90], [255, 255]];

test('Catmull-Rom interpola: pasa exactamente por (64, 100) y (128, 90)', () => {
  const slopes = catmullRomSlopes(CONTROL);
  return evaluateCatmullRom(CONTROL, slopes, 64) === 100 && evaluateCatmullRom(CONTROL, slopes, 128) === 90;
});

test('Catmull-Rom con puntos colineales es la recta: y(x) = x', () => {
  const values = sampleCurve([[0, 0], [100, 100], [255, 255]], CurveMethod.CATMULL_ROM);
  return values.every((y, x) => Math.abs(y - x) < 1e-9);
});

test('Bézier aproxima: pasa por los extremos y no por el punto interior (64, 100)', () => {
  const start = bezierPoint(CONTROL, 0);
  const end = bezierPoint(CONTROL, 1);
  const values = sampleCurve(CONTROL, CurveMethod.BEZIER);
  return start.join() === '0,0' && end.join() === '255,255' && Math.abs(values[64] - 100) > 10;
});

test('de Casteljau con 4 puntos coincide con la cúbica de Bernstein', () => {
  const [p0, p1, p2, p3] = CONTROL;
  return [0.2, 0.5, 0.9].every((t) => {
    const u = 1 - t;
    const expected = [0, 1].map((k) =>
      u * u * u * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t * t * t * p3[k]);
    const point = bezierPoint(CONTROL, t);
    return Math.abs(point[0] - expected[0]) < 1e-9 && Math.abs(point[1] - expected[1]) < 1e-9;
  });
});

test('Tabla de la curva identidad: LUT[i] = i con ambos métodos', () =>
  [CurveMethod.CATMULL_ROM, CurveMethod.BEZIER].every((method) =>
    buildCurveLut(IDENTITY_CURVE, method).every((value, i) => value === i)));

test('Catmull-Rom sobrepasa [0, 255] junto a un salto brusco (100, 0)–(110, 255); la tabla lo acota', () => {
  // La tangente del salto obliga a los tramos planos vecinos a bajar de 0 y a subir de 255
  const steep = [[0, 0], [100, 0], [110, 255], [255, 255]];
  const values = sampleCurve(steep, CurveMethod.CATMULL_ROM);
  const overshoot = values.some((y) => y < 0) && values.some((y) => y > 255);
  const lut = buildCurveLut(steep, CurveMethod.CATMULL_ROM);
  return overshoot && lut.every((v) => v >= 0 && v <= 255);
});

test('Bézier con puntos de control crecientes da una tabla no decreciente', () => {
  const lut = buildCurveLut([[0, 0], [64, 20], [192, 235], [255, 255]], CurveMethod.BEZIER);
  return lut.every((value, i) => i === 0 || value >= lut[i - 1]);
});

test('Composición de tablas: LUT[v] = exterior[interior[v]]', () => {
  const inner = buildCurveLut([[0, 0], [128, 64], [255, 255]], CurveMethod.CATMULL_ROM);
  const outer = buildCurveLut([[0, 0], [64, 32], [255, 255]], CurveMethod.CATMULL_ROM);
  return composeLuts(outer, inner)[128] === 32;
});

test('Curva de tono: maestra (128 → 64) y luego R (64 → 32) sobre gris 128 da (32, 64, 64)', () => {
  const params = {
    method: CurveMethod.CATMULL_ROM,
    master: [[0, 0], [128, 64], [255, 255]],
    red: [[0, 0], [64, 32], [255, 255]],
    green: IDENTITY_CURVE,
    blue: IDENTITY_CURVE,
  };
  return samePixels(pixelsOf(applyToneCurve(row([[128, 128, 128, 77]]), params)), [[32, 64, 64, 77]]);
});

test('Curva de tono identidad: la imagen no cambia', () => {
  const source = noise();
  const params = { method: CurveMethod.BEZIER, master: IDENTITY_CURVE, red: IDENTITY_CURVE, green: IDENTITY_CURVE, blue: IDENTITY_CURVE };
  return applyToneCurve(source, params).data.every((value, i) => value === source.data[i]);
});

test('isIdentityCurve: verdadera solo si todos los puntos están sobre y = x', () =>
  isIdentityCurve([[0, 0], [90, 90], [255, 255]]) && !isIdentityCurve([[0, 0], [90, 91], [255, 255]]));

// --- Ruido fractal ---------------------------------------------------------------

/**
 * Rugosidad media: promedio de |h(x+1) − h(x)| entre vecinos horizontales.
 *
 * @param {Float32Array} field
 * @param {number} size
 * @returns {number}
 */
function roughness(field, size) {
  let total = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size - 1; x++) {
      total += Math.abs(field[y * size + x + 1] - field[y * size + x]);
    }
  }
  return total / (size * (size - 1));
}

test('Generador con semilla: misma semilla, misma secuencia; valores en [0, 1)', () => {
  const a = createRandom(42);
  const b = createRandom(42);
  const first = Array.from({ length: 100 }, a);
  const second = Array.from({ length: 100 }, b);
  return first.join() === second.join() && first.every((v) => v >= 0 && v < 1);
});

test('Rejilla 2ⁿ + 1: lado 1000 → 1025, 300 → 513, 4000 → 2049 (máximo)', () =>
  gridSizeFor(1000) === 1025 && gridSizeFor(300) === 513 && gridSizeFor(4000) === 2049);

test('Diamante-cuadrado: normalizado a [0, 1], reproducible con la semilla y distinto con otra', () => {
  const field = diamondSquare(65, 0.5, createRandom(7));
  const again = diamondSquare(65, 0.5, createRandom(7));
  const other = diamondSquare(65, 0.5, createRandom(8));
  const min = Math.min(...field);
  const max = Math.max(...field);
  return field.length === 65 * 65 && min === 0 && max === 1 &&
    field.every((v, i) => v === again[i]) && field.some((v, i) => v !== other[i]);
});

test('Mayor H, superficie más suave: la rugosidad decrece con H', () => {
  const [rough, medium, smooth] = [0.1, 0.5, 0.9].map((h) => roughness(diamondSquare(129, h, createRandom(3)), 129));
  return rough > medium && medium > smooth;
});

test('Mezclas: multiplicar por 1 y pantalla con 0 dejan b; superposición con n = ½ deja b', () =>
  [0.1, 0.4, 0.5, 0.8].every((b) =>
    Math.abs(blendNoise(b, 1, NoiseBlend.MULTIPLY) - b) < 1e-12 &&
    Math.abs(blendNoise(b, 0, NoiseBlend.SCREEN) - b) < 1e-12 &&
    Math.abs(blendNoise(b, 0.5, NoiseBlend.OVERLAY) - b) < 1e-12));

test('Mezclas: multiplicar oscurece (b·n ≤ b) y pantalla aclara (≥ b)', () =>
  [0.2, 0.7].every((b) => [0.1, 0.6].every((n) =>
    blendNoise(b, n, NoiseBlend.MULTIPLY) <= b && blendNoise(b, n, NoiseBlend.SCREEN) >= b)));

test('Ruido con intensidad 0: la imagen no cambia', () => {
  const source = noise();
  const result = applyNoise(source, { ...DEFAULT_NOISE, intensity: 0 });
  return result.data.every((value, i) => value === source.data[i]);
});

test('Ruido en la vista previa: a media resolución con escala ½ coincide con el completo (±6)', () => {
  const gray = (width, height) => grayImage(Array.from({ length: height }, () => new Array(width).fill(128)));
  const params = { ...DEFAULT_NOISE, intensity: 1, mode: NoiseBlend.MULTIPLY };
  const full = applyNoise(gray(256, 128), params);
  const half = applyNoise(gray(128, 64), params, { scale: 0.5 });
  return [[100, 50], [30, 10], [200, 120]].every(([x, y]) =>
    Math.abs(full.getPixel(x, y).r - half.getPixel(x / 2, y / 2).r) <= 6);
});

// --- Historial de deshacer y rehacer ------------------------------------------

test('Historial: deshacer y rehacer recorren los estados en orden', () => {
  const history = new History();
  history.reset('A');
  history.push('B');
  history.push('C');
  return history.undo() === 'B' && history.undo() === 'A' && history.undo() === null &&
    history.redo() === 'B' && history.redo() === 'C' && history.redo() === null;
});

test('Historial: un estado nuevo tras deshacer descarta lo que se podía rehacer', () => {
  const history = new History();
  history.reset('A');
  history.push('B');
  history.undo();
  history.push('D');
  return !history.canRedo && history.undo() === 'A';
});

test('Historial: registrar el mismo estado que el actual no agrega nada', () => {
  const history = new History();
  history.reset('A');
  return history.push('A') === false && !history.canUndo;
});

test(`Historial: límite de ${DEFAULT_HISTORY_LIMIT} estados, se descarta el más antiguo`, () => {
  const history = new History();
  history.reset('0');
  for (let i = 1; i <= 40; i++) {
    history.push(String(i));
  }
  let undos = 0;
  let oldest = null;
  for (let state = history.undo(); state !== null; state = history.undo()) {
    undos++;
    oldest = state;
  }
  return history.states.length === DEFAULT_HISTORY_LIMIT && undos === DEFAULT_HISTORY_LIMIT - 1 && oldest === '11';
});

test('Pipeline: snapshot y restore reproducen el mismo resultado y conservan los ids', () => {
  const pipeline = new Pipeline();
  pipeline.setSource(noise());
  pipeline.addOperation({ type: 'brightness', params: { amount: 40 }, fn: brightness, stage: OperationStage.PIXEL });
  pipeline.addOperation({ type: 'invert', params: {}, fn: invert, stage: OperationStage.PIXEL });
  const before = pipeline.apply();
  const saved = JSON.stringify(pipeline.snapshot());
  pipeline.clear();
  const functions = { brightness, invert };
  pipeline.restore(JSON.parse(saved), (type) => functions[type]);
  const after = pipeline.apply();
  const newId = pipeline.addOperation({ type: 'invert', params: {}, fn: invert, stage: OperationStage.PIXEL });
  return before.data.every((v, i) => v === after.data[i]) && pipeline.operations.map((op) => op.id).join() === `1,2,${newId}` && newId === 3;
});

test('Pipeline: el snapshot es una copia; editar después no lo altera', () => {
  const pipeline = new Pipeline();
  pipeline.setSource(noise());
  const id = pipeline.addOperation({ type: 'brightness', params: { amount: 40 }, fn: brightness, stage: OperationStage.PIXEL });
  const snapshot = pipeline.snapshot();
  pipeline.updateOperation(id, { amount: 90 });
  return snapshot[0].params.amount === 40;
});

// --- Histograma ------------------------------------------------------------------

test('Histograma: cuenta por canal solo los píxeles con alfa > 0', () => {
  const h = computeHistogram(row([[0, 0, 0, 255], [255, 255, 255, 255], [255, 0, 0, 255], [10, 20, 30, 0]]));
  return h.count === 3 &&
    h.red[0] === 1 && h.red[255] === 2 && h.red[10] === 0 &&
    h.green[0] === 2 && h.green[255] === 1 && h.green[20] === 0 &&
    h.blue[0] === 2 && h.blue[255] === 1;
});

test('Histograma: luma μ = (0 + 255 + 76.245)/3 = 110.415 y σ = √(23612.766675 − 110.415²) = 106.8705', () => {
  const h = computeHistogram(row([[0, 0, 0, 255], [255, 255, 255, 255], [255, 0, 0, 255]]));
  return Math.abs(h.lumaMean - 110.415) < 1e-6 && Math.abs(h.lumaDeviation - 106.8705) < 1e-3;
});

test('Histograma: saturados — negro y rojo tienen un canal en 0 (2/3); blanco y rojo uno en 255 (2/3)', () => {
  const h = computeHistogram(row([[0, 0, 0, 255], [255, 255, 255, 255], [255, 0, 0, 255]]));
  return Math.abs(h.shadowClipped - 2 / 3) < 1e-12 && Math.abs(h.highlightClipped - 2 / 3) < 1e-12;
});

test('Histograma: imagen uniforme gris 128 → μ = 128, σ = 0, sin saturados', () => {
  const h = computeHistogram(row([[128, 128, 128, 255], [128, 128, 128, 255], [128, 128, 128, 255]]));
  return Math.abs(h.lumaMean - 128) < 1e-9 && h.lumaDeviation < 1e-6 && h.shadowClipped === 0 && h.highlightClipped === 0;
});

test('Histograma: brillo +10 desplaza las barras 100 → 110 y 150 → 160; 250 se satura en 255', () => {
  const h = computeHistogram(brightness(row([[100, 100, 100, 255], [150, 150, 150, 255], [250, 250, 250, 255]]), { amount: 10 }));
  return h.red[110] === 1 && h.red[160] === 1 && h.red[255] === 1 && h.red[100] === 0 && Math.abs(h.highlightClipped - 1 / 3) < 1e-12;
});

test('Histograma: posterizar a 4 niveles deja a lo sumo 4 barras por canal (0, 85, 170, 255)', () => {
  const h = computeHistogram(posterize(noise(), { levels: 4 }));
  return [h.red, h.green, h.blue].every((bins) =>
    bins.every((value, level) => value === 0 || [0, 85, 170, 255].includes(level)));
});

test('Histograma: imagen totalmente transparente → sin píxeles contados', () => {
  const h = computeHistogram(row([[10, 20, 30, 0], [40, 50, 60, 0]]));
  return h.count === 0 && h.lumaMean === 0 && h.lumaDeviation === 0;
});

// --- Corrección de perspectiva (homografía) --------------------------------------

const near = (a, b, tolerance = 1e-9) => Math.abs(a - b) <= tolerance;

test('Eliminación gaussiana: 2x + y − z = 8, −3x − y + 2z = −11, −2x + y + 2z = −3 → (2, 3, −1)', () => {
  const [x, y, z] = solveLinearSystem([[2, 1, -1], [-3, -1, 2], [-2, 1, 2]], [8, -11, -3]);
  return near(x, 2) && near(y, 3) && near(z, -1);
});

test('Eliminación gaussiana: el pivoteo parcial resuelve un sistema con a₁₁ = 0 (y = 3, x = 5)', () => {
  const [x, y] = solveLinearSystem([[0, 1], [1, 0]], [3, 5]);
  return near(x, 5) && near(y, 3);
});

test('Eliminación gaussiana: un sistema singular se rechaza', () => {
  try {
    solveLinearSystem([[1, 2], [2, 4]], [1, 2]);
    return false;
  } catch (error) {
    return error instanceof RangeError;
  }
});

test('Homografía del cuadrado unitario a uno escalado ×2 y trasladado (1, 1): H = [2 0 1; 0 2 1; 0 0 1]', () => {
  const h = homographyFromPoints(IDENTITY_CORNERS, [[1, 1], [3, 1], [3, 3], [1, 3]]);
  return [2, 0, 1, 0, 2, 1, 0, 0, 1].every((value, k) => near(h[k], value));
});

test('Homografía a un trapecio: lleva cada esquina a la suya y tiene fila proyectiva (h31, h32) ≠ 0', () => {
  const trapezoid = [[0, 0], [4, 0], [3, 2], [1, 2]];
  const h = homographyFromPoints(IDENTITY_CORNERS, trapezoid);
  const mapped = IDENTITY_CORNERS.map(([x, y]) => applyToPoint(h, x, y));
  return mapped.every((point, k) => near(point.x, trapezoid[k][0]) && near(point.y, trapezoid[k][1])) &&
    (Math.abs(h[6]) > 1e-6 || Math.abs(h[7]) > 1e-6);
});

test('Homografía: el centro del cuadrado va al cruce de las diagonales del trapecio, (2, 4/3), no a su centroide (2, 1)', () => {
  const h = homographyFromPoints(IDENTITY_CORNERS, [[0, 0], [4, 0], [3, 2], [1, 2]]);
  const center = applyToPoint(h, 0.5, 0.5);
  return near(center.x, 2) && near(center.y, 4 / 3);
});

test('Cuadrilátero convexo: cuadrado sí; cruzado (moño), con esquina hacia dentro o con tres alineados no', () =>
  isConvexQuad([[0, 0], [1, 0], [1, 1], [0, 1]]) &&
  !isConvexQuad([[0, 0], [1, 0], [0, 1], [1, 1]]) &&
  !isConvexQuad([[0, 0], [4, 0], [1, 1], [0, 4]]) &&
  !isConvexQuad([[0, 0], [1, 0], [2, 0], [0, 1]]));

test('Tamaño rectificado del trapecio (0,0) (4,0) (3,2) (1,2): ancho max(4, 2) = 4, alto round(√5) = 2', () => {
  const size = rectifiedSize([[0, 0], [4, 0], [3, 2], [1, 2]]);
  return size.width === 4 && size.height === 2;
});

/**
 * Ruido opaco: la bilineal trabaja con color premultiplicado, así que en
 * un píxel de alfa 0 el color no se conserva y no sirve para comparar
 * resultados exactos.
 *
 * @returns {ImageBuffer}
 */
function opaqueNoise() {
  const buffer = noise();
  for (let i = 3; i < buffer.data.length; i += 4) {
    buffer.data[i] = 255;
  }
  return buffer;
}

test('Perspectiva con las esquinas de la imagen: identidad exacta', () => {
  const source = opaqueNoise();
  const result = rectifyPerspective(source, { corners: IDENTITY_CORNERS, interpolation: Interpolation.BILINEAR });
  return isIdentityPerspective({ corners: IDENTITY_CORNERS }) &&
    result.width === source.width && result.height === source.height &&
    result.data.every((value, i) => value === source.data[i]);
});

test('Perspectiva sobre un rectángulo alineado (¼ a ¾) equivale a recortarlo, píxel a píxel', () => {
  const source = opaqueNoise();
  const corners = [[0.25, 0.25], [0.75, 0.25], [0.75, 0.75], [0.25, 0.75]];
  const result = rectifyPerspective(source, { corners, interpolation: Interpolation.BILINEAR });
  const crop = cropBuffer(source, { x: 16, y: 16, width: 32, height: 32 });
  return !isIdentityPerspective({ corners }) && result.width === 32 && result.height === 32 &&
    result.data.every((value, i) => value === crop.data[i]);
});

test('Perspectiva: deformar un degradado R = 4x, G = 4y con H y rectificarlo lo recupera (error medio < 1.5)', () => {
  const size = 64;
  const gradient = new ImageBuffer(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      gradient.setPixel(x, y, 4 * x, 4 * y, 0, 255);
    }
  }
  const quad = [[0.15, 0.1], [0.8, 0.2], [0.9, 0.85], [0.05, 0.75]];
  const rectangle = [[0, 0], [size, 0], [size, size], [0, size]];
  const warpCorners = quad.map(([x, y]) => [x * size, y * size]);
  const warped = applyHomography(gradient, homographyFromPoints(rectangle, warpCorners), size, size);
  const restored = rectifyPerspective(warped, { corners: quad, interpolation: Interpolation.BILINEAR });
  // Valor esperado en el punto continuo X del original (centros en i + 0.5): 4·(X − 0.5), acotado al borde
  const expected = (coordinate) => 4 * Math.min(size - 1, Math.max(0, coordinate - 0.5));
  let error = 0;
  for (let y = 0; y < restored.height; y++) {
    for (let x = 0; x < restored.width; x++) {
      const { r, g } = restored.getPixel(x, y);
      error += Math.abs(r - expected(((x + 0.5) * size) / restored.width)) +
        Math.abs(g - expected(((y + 0.5) * size) / restored.height));
    }
  }
  return error / (2 * restored.width * restored.height) < 1.5;
});

test('Perspectiva con un cuadrilátero no convexo: se rechaza', () => {
  try {
    rectifyPerspective(noise(), { corners: [[0, 0], [1, 0], [0, 1], [1, 1]], interpolation: Interpolation.BILINEAR });
    return false;
  } catch (error) {
    return error instanceof RangeError;
  }
});

// --- Memorización del pipeline -------------------------------------------------

/**
 * Pipeline de dos operaciones que cuentan cuántas veces se ejecutan.
 *
 * @returns {{pipeline: Pipeline, calls: number[], ids: number[]}}
 */
function countingPipeline() {
  const calls = [0, 0];
  const pipeline = new Pipeline();
  pipeline.setSource(noise());
  const ids = [0, 1].map((k) => pipeline.addOperation({
    type: `op${k}`,
    params: { value: k },
    fn: (buffer) => {
      calls[k]++;
      return buffer.clone();
    },
    stage: OperationStage.PIXEL,
  }));
  return { pipeline, calls, ids };
}

test('Memorización: repetir sin cambios no ejecuta ninguna operación', () => {
  const { pipeline, calls } = countingPipeline();
  pipeline.apply({ memoize: true });
  pipeline.apply({ memoize: true });
  return calls.join() === '1,1';
});

test('Memorización: cambiar la última operación solo recalcula esa', () => {
  const { pipeline, calls, ids } = countingPipeline();
  pipeline.apply({ memoize: true });
  pipeline.updateOperation(ids[1], { value: 9 });
  pipeline.apply({ memoize: true });
  return calls.join() === '1,2';
});

test('Memorización: cambiar la primera recalcula todo; sin memoize siempre se recalcula', () => {
  const { pipeline, calls, ids } = countingPipeline();
  pipeline.apply({ memoize: true });
  pipeline.updateOperation(ids[0], { value: 7 });
  pipeline.apply({ memoize: true });
  pipeline.apply();
  pipeline.apply();
  return calls.join() === '4,4';
});

test('Memorización: la primera operación recibe el mismo buffer aunque cambien sus parámetros', () => {
  const inputs = [];
  const pipeline = new Pipeline();
  pipeline.setSource(noise());
  const id = pipeline.addOperation({
    type: 'spy', params: { value: 0 }, fn: (buffer) => { inputs.push(buffer); return buffer.clone(); }, stage: OperationStage.PIXEL,
  });
  pipeline.apply({ memoize: true });
  pipeline.updateOperation(id, { value: 1 });
  pipeline.apply({ memoize: true });
  return inputs.length === 2 && inputs[0] === inputs[1];
});

test('Memorización: otra fuente u otra escala no reutiliza resultados', () => {
  const { pipeline, calls } = countingPipeline();
  pipeline.apply({ memoize: true });
  pipeline.apply({ memoize: true, source: noise(), scale: 0.5 });
  return calls.join() === '2,2';
});

// --- Reporte -----------------------------------------------------------------

const failed = results.filter((result) => !result.passed).length;
const lines = results.map(({ name, passed }) =>
  `<span class="${passed ? 'pass' : 'fail'}">${passed ? 'PASA ' : 'FALLA'}</span> ${name}`);
lines.push('', `${results.length - failed} de ${results.length} pruebas pasan.`);
document.getElementById('results').innerHTML = lines.join('\n');
