# Asistente de compras con Gemini

Aplicación en español para analizar presupuestos comerciales en PDF, correos y ofertas introducidas a mano. Desarrollada por Lázaro Díaz Montelongo. Una tienda puede comparar proveedores que expresan sus precios en unidades o paquetes y tomar una decisión en función del coste total y la fecha de entrega.

## Prueba el caso de compra
Abre **Probar el ejemplo**. Para 60 cajas, Cartonajes Anaga entrega la cantidad exacta por 270 €. Al pasar a 72, Embalajes Teide gana por 320,40 € frente a 324 €. En **Comparar mis presupuestos** puedes probar las dos fuentes ficticias de `public/demos/asistente-compras/`.

## Cómo funciona
- Seleccionar un PDF o pegar un correo de presupuesto inicia la extracción cuando Gemini está configurado. Puedes revisar la fuente y corregir cada ficha.
- Gemini interpreta las condiciones y las peticiones. El servidor guarda la clave y llama a la API. La comparación trabaja con céntimos enteros y considera múltiplos de compra, portes y entrega.
- Los portes desconocidos y las dudas sobre el tipo de precio requieren revisión. La comparación local y la descarga del borrador funcionan también con datos introducidos a mano.

## Ejecutar en Windows
Instala Node.js 24 LTS (incluye npm). En el Explorador, abre la carpeta que contiene package.json, escribe cmd en la barra de direcciones y pulsa Intro.

```sh
npm ci
npm run dev
```

Abre la dirección Local que indique la terminal. Para detener la aplicación, pulsa Ctrl+C.

### Activar Gemini en tu equipo
Copia .env.example como .env en esta misma carpeta. Abre la copia con un editor y añade tu clave tras GEMINI_API_KEY=. Reinicia la aplicación. Las credenciales de la vista previa de Lovable permanecen en aquel entorno. Si activas el servicio en un alojamiento, configura GEMINI_API_KEY en los secretos del servidor. Evita el prefijo VITE_ para cualquier credencial.

## Verificación y ejecución de la compilación
```sh
npm test
npm run build
npm start
```

El servidor de la compilación escucha en http://localhost:3000 y admite la variable PORT. Las funciones de extracción requieren un servidor con salida HTTPS a la API de Google. Para una demo pública hace falta alojamiento con ejecución en servidor. La publicación del código en GitHub es un paso independiente.

## Procedencia
Edición independiente extraída de la revisión de Lovable `24c23a23f15177b0c4686791ccbc3594df048955`. Comparte las fichas, lógica de negocio, integración con Gemini y pruebas de esa revisión. La entrada, navegación y configuración de compilación se adaptaron para ejecutar el asistente fuera del portfolio.

### Cuota del proveedor

El servidor reserva hasta 120 llamadas a Gemini por hora, incluidos los reintentos. Guarda únicamente sus marcas de tiempo en SQLite, por defecto en `~/.asistente-compras/quota.sqlite`. En contenedores configura `GEMINI_QUOTA_DB` en un volumen persistente. Los procesos que comparten ese archivo en un mismo host comparten la cuota. Para varios hosts con discos independientes, establece también el límite del proyecto en el proveedor. Si el contador no está disponible, la calculadora manual sigue funcionando.
