# PixLab

Editor de imágenes con filtros de color, transformaciones geométricas y proyectivas, convolución, iluminación, curvas de tono, ruido fractal y sistema de partículas, implementado **desde cero** con manipulación directa de píxeles sobre HTML5 Canvas.

Proyecto final de la asignatura **Graficación por Computadora**, ESCOM (IPN), semestre agosto-diciembre 2026.

## Descripción

PixLab carga una imagen y aplica sobre ella operaciones de graficación por computadora calculadas píxel por píxel. No usa `ctx.filter`, ni `ctx.rotate`/`ctx.scale`, ni bibliotecas de procesamiento de imagen. Cada técnica recorre el arreglo `Uint8ClampedArray` de `ImageData` y recalcula los canales con su fórmula.

Las ediciones son **no destructivas**: la imagen original nunca se modifica. El resultado se recalcula desde ella aplicando una lista ordenada de operaciones, cada una de las cuales puede modificarse o quitarse en cualquier momento.

### Estado actual

Orden de fases según la especificación del proyecto:

| Fase | Contenido | Estado |
|---|---|---|
| 1 | Carga por selector y arrastrar y soltar, lienzo de dos capas | Terminada |
| 2 | Filtros de color, pipeline no destructivo, previsualización en vivo | Terminada |
| 3 | Rotación, reflexión, escalado, sesgado y recorte con matrices homogéneas | Terminada |
| 3.5 | Primitivas propias: Bresenham, DDA, círculo del punto medio, Cohen-Sutherland | Terminada |
| 4 | Convolución, detección de bordes con Sobel, previsualización reducida | Terminada |
| 5 | Sistema de partículas y exportación PNG/JPG | Terminada |
| 6 | Iluminación de Phong por mapa de normales | Terminada |
| 7 | Curva de tono paramétrica: Hermite, Catmull-Rom y Bézier | Terminada |
| 8 | Ruido fractal por desplazamiento del punto medio | Terminada |
| 9 | Corrección de perspectiva, deshacer y rehacer, histograma | Terminada |

### Técnicas implementadas

- **Filtros de color:** escala de grises con variante seleccionable (BT.601, BT.709 y promedio), sepia por matriz de color, negativo, brillo, contraste, umbralización, posterización y saturación mediante conversión RGB ↔ HSV.
- **Tablas de consulta (LUT)** en los filtros por canal: unas 3.6 veces más rápidas que el cálculo directo.
- **Transformaciones geométricas:** rotación en ángulo arbitrario alrededor del centro, reflexión, escalado y sesgado con matrices homogéneas 3×3 propias, compuestas en una sola matriz y aplicadas por mapeo inverso. Interpolación seleccionable: vecino más cercano o bilineal con alfa premultiplicado.
- **Recorte interactivo** por arrastre del ratón, con manejadores para redimensionar, siempre en coordenadas de la imagen original.
- **Corrección de perspectiva:** homografía calculada a partir de cuatro esquinas que se arrastran sobre la imagen (sistema de 8 × 8 resuelto por eliminación gaussiana con pivoteo parcial) y aplicada por mapeo inverso con división homogénea. La guía muestra una rejilla proyectiva que converge hacia los puntos de fuga.
- **Primitivas propias:** la interfaz sobre la imagen se dibuja con Bresenham, circunferencia y círculo relleno por punto medio, y recorte de segmentos de Cohen-Sutherland, escribiendo directamente sobre el `ImageData`; nunca con `lineTo`, `arc` ni `strokeRect`.
- **Zoom** de 25 % a 1600 % con desplazamiento, basado en la transformación ventana-puerto de vista.
- **Convolución:** motor genérico para kernels de cualquier lado impar (caja, gaussianos, enfoque, relieve, laplaciano), desenfoque gaussiano de σ variable por convolución separable, y detección de bordes de Sobel con visualización de la dirección del gradiente como matiz.
- **Curva de tono:** curva maestra y por canal editables con puntos de control, construidas con Catmull-Rom (Hermite que interpola) o Bézier por de Casteljau (que aproxima), y aplicadas por tablas de consulta compuestas.
- **Iluminación:** la luma se interpreta como relieve; sus normales se derivan con Sobel y se iluminan con el modelo de Phong o de Blinn-Phong y una luz puntual que se arrastra sobre la imagen. Incluye la vista del mapa de normales.
- **Ruido fractal:** algoritmo diamante-cuadrado con exponente de Hurst ajustable (dimensión fractal D = 3 − H), semilla reproducible y mezcla por superposición, multiplicación o pantalla; validado estimando H por variograma.
- **Sistema de partículas:** nieve, destellos y bokeh animados sobre la imagen, con integración de Euler semi-implícita, rasterización propia y composición over de Porter-Duff o aditiva, implementadas a mano.
- **Exportación** a PNG o JPG (con calidad ajustable) a resolución completa, con las partículas en su estado actual.
- **Previsualización reducida:** mientras se arrastra un deslizador sobre una imagen grande, el pipeline se aplica a una copia reducida por promedio de áreas (unas 16 veces más rápido) y al soltar se recalcula a resolución completa.
- **Histograma RGB en tiempo real**, con media y desviación de la luma y porcentaje de píxeles saturados; las barras se suman con composición aditiva.
- **Deshacer y rehacer** (30 pasos) guardando la lista de operaciones serializada, unos cientos de bytes por estado en lugar de una copia de la imagen.
- **Pipeline no destructivo** con orden fijo por etapa: recorte, perspectiva, transformación afín y operaciones de píxel.

Cada función documenta en su comentario la técnica de graficación que implementa y la fórmula que aplica. Las pruebas unitarias, las mediciones de rendimiento y las comparativas visuales se ejecutan en el navegador (ver **Ejecución**).

## Tecnologías

| Capa | Tecnología |
|---|---|
| Lenguaje | JavaScript ES6+ con módulos nativos, sin transpilación |
| Gráficos | HTML5 Canvas 2D (`getImageData` / `putImageData`) |
| Interfaz | HTML5 y CSS3 (variables CSS, grid, flexbox, consultas de contenedor) |
| Control de versiones | Git y GitHub |

No tiene dependencias de producción ni requiere instalar paquetes.

## Integrante

- Eduardo García Alonso

## Instalación

Solo se necesita un navegador moderno (Chrome, Edge, Firefox o Safari recientes) y un servidor HTTP estático. Python 3 sirve para esto:

```bash
git clone <url-del-repositorio>
cd PixLab
```

## Ejecución

Los módulos ES de JavaScript no funcionan desde `file://`, así que el proyecto debe servirse por HTTP:

```bash
python -m http.server 8000
```

Después, abrir en el navegador:

- Aplicación: <http://localhost:8000>
- Pruebas unitarias: <http://localhost:8000/tests/>
- Mediciones de rendimiento: <http://localhost:8000/tests/benchmark.html>
- Comparativas visuales (figuras 1 a 8): <http://localhost:8000/tests/comparativas.html>

Como alternativa, también sirve `npx vite` si se tiene Node.js instalado.

Si después de modificar el código el navegador sigue mostrando la versión anterior, recargar con **Ctrl+F5**: el servidor de Python no desactiva la caché y el navegador puede reutilizar módulos viejos.

## Uso

1. Cargar una imagen con **Abrir imagen** o arrastrándola sobre el lienzo.
2. Ajustar brillo, contraste y saturación con los deslizadores. Umbral y posterización se activan con su casilla o al mover su deslizador.
3. Activar la escala de grises y elegir su variante en el selector; cambiarla con el filtro activo permite comparar las tres al instante. Sepia y negativo se aplican con sus botones.
4. En **Transformaciones**, ajustar rotación (con giros rápidos de 90°), reflexión, escala y sesgado, y elegir el método de interpolación. **Recortar…** muestra la imagen original para arrastrar la región; los círculos de las esquinas la redimensionan, <kbd>Enter</kbd> la aplica y <kbd>Esc</kbd> cancela. **Corregir perspectiva…** muestra cuatro esquinas: se arrastran a los vértices del plano que debe quedar rectangular (una hoja, una fachada) y se aplica con <kbd>Enter</kbd>.
5. En **Convolución**, activar el desenfoque gaussiano y ajustar σ, o aplicar un kernel o la detección de bordes con sus botones.
6. En **Curva de tono**, elegir la curva (Maestra, R, G o B) y hacer clic en la gráfica para agregar puntos; arrastrarlos los mueve y doble clic los quita.
7. En **Iluminación**, activar la casilla y arrastrar sobre la imagen para mover la luz; los deslizadores ajustan el relieve, la altura de la luz y los coeficientes ka, kd, ks y n.
8. En **Ruido fractal**, activar la casilla y ajustar la rugosidad H (grano con H bajo, nubes con H alto), la intensidad y el modo de mezcla; **Nueva semilla** genera otro ruido.
9. En **Partículas**, elegir un efecto y ajustar su densidad; la línea inferior muestra las partículas vivas y los cuadros por segundo.
10. En **Archivo → Exportar**, elegir PNG o JPG y pulsar **Descargar**; la casilla decide si se incluyen las partículas.
11. Con la barra de zoom de la esquina superior derecha: **−**, **+**, **100 %** y **Ajustar**. Al ampliar, cada píxel se ve como un bloque.
12. La sección **Operaciones** muestra la cadena en el orden en que se aplica. Cualquier operación se quita con ✕, y **Restablecer** vuelve a la imagen original.
13. **Deshacer** y **Rehacer** (o <kbd>Ctrl</kbd>+<kbd>Z</kbd> y <kbd>Ctrl</kbd>+<kbd>Y</kbd>) recorren los últimos 30 cambios; el arrastre completo de un deslizador cuenta como un solo cambio.
14. La sección **Histograma** muestra la distribución de los tres canales del resultado, la media (μ) y la desviación (σ) de la luma y el porcentaje de píxeles saturados en 0 y 255.

## Evidencias visuales

Comparativas generadas con el código del proyecto: mapeo directo contra inverso, vecino más cercano contra bilineal, una interpolación contra seis sucesivas, circunferencia por punto medio contra paramétrica, convolución gaussiana y bordes de Sobel con la dirección del gradiente como matiz, el modelo de iluminación de Phong término a término, curvas que interpolan contra curvas que aproximan, y ruido fractal con tres exponentes de Hurst.

![Comparativas de transformaciones y primitivas](assets/evidencias/comparativas.png)

Corrección de perspectiva: las esquinas marcadas sobre una hoja fotografiada en ángulo, con la rejilla proyectiva, y la hoja rectificada:

![Esquinas de la perspectiva](assets/evidencias/fase9-perspectiva-esquinas.png)

![Hoja rectificada](assets/evidencias/fase9-perspectiva-resultado.png)

Histograma con composición aditiva de los tres canales:

![Histograma](assets/evidencias/fase9-histograma.png)

Textura de nubes por ruido fractal compuesta sobre un degradado:

![Ruido fractal](assets/evidencias/fase8-ruido-fractal.png)

Editor de la curva de tono con una curva en S de contraste:

![Curva de tono](assets/evidencias/fase7-curva-tono.png)

Iluminación de Phong sobre la imagen, con el manejador de la luz:

![Iluminación de Phong](assets/evidencias/fase6-iluminacion.png)

Efecto bokeh compuesto de forma aditiva sobre la imagen:

![Efecto bokeh](assets/evidencias/fase5-bokeh.png)

Guía de recorte dibujada con primitivas propias, con zoom al 400 %:

![Guía de recorte con zoom](assets/evidencias/fase3-5-guia-recorte-zoom.png)

*Pendiente: capturas con fotografías propias de cada técnica y comparativa de las tres variantes de escala de grises.*

## Atribución de recursos

- Las imágenes de prueba de `tests/` se generan por código (ruido pseudoaleatorio y degradados), por lo que no tienen procedencia externa.
- Imágenes de muestra en `assets/samples/`: *pendiente; declarar aquí autor, fuente y licencia de cada una.*

## Uso de herramientas de IA

| Herramienta | Uso |
|---|---|
| Claude Code (Anthropic) | Generación de código y documentación de las fases 1 a 9 a partir de la especificación del proyecto, pruebas automatizadas en el navegador, mediciones y redacción de borradores del documento técnico |

**Aportaciones propias:** *pendiente de completar por el autor.*
