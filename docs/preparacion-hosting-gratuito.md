# Preparación del alojamiento gratuito

Esta preparación conserva los servicios actuales de Rosa Boutique. No cambia
`render.yaml`, la base de datos, sus claves, el diseño ni las funciones comerciales.
El cambio de plan y la retirada del disco se realizan únicamente después de
completar las comprobaciones y revisar la interrupción prevista con el propietario.

## Dependencias que deben conservarse

| Componente | Preparación necesaria |
| --- | --- |
| MongoDB Atlas | Conservar conexión, base, índices y claves de cifrado. No ejecutar instaladores ni semillas. |
| Cloudinary | Conservar cuenta y credenciales; comprobar imágenes del catálogo y del diseño. |
| `/uploads` | Comparar los archivos actuales con los incluidos en la imagen Docker. Copiar cualquier archivo nuevo o modificado a un destino permanente antes de retirar el disco. |
| Copias existentes | Descargar archivos cifrados y sus registros JSON; comparar tamaño y SHA-256 fuera de Render. Mantener la clave de descifrado en un gestor privado separado de las copias. |
| Copia previa al cambio | Generar una copia reciente de la base y de los archivos mediante el flujo protegido del panel. El respaldo actual pausa las compras mientras garantiza consistencia. Comprobar restauración y extracción. |
| Copias futuras | Elegir y probar almacenamiento externo o descarga al equipo después de cada ejecución. En Free, el historial local y los archivos temporales desaparecen al reiniciar o suspenderse el servidor. |
| Correo | Conservar el remitente; conectar y probar un transporte compatible antes del cambio. Gmail por SMTP 465 no funciona en Render Free. Gmail API por HTTPS es una alternativa que requiere autorización OAuth de la cuenta y credenciales propias. |
| Trabajos en segundo plano | Comprobar reservas, tareas de facturación y notificaciones pendientes al despertar el servidor. La inactividad del plan gratuito interrumpe la ejecución continua. |

Los nombres de variables no contienen los valores secretos. No copiar valores de
MongoDB, SMTP, cifrado ni OAuth a Git, capturas o registros públicos. Conservar los
informes del inventario en un destino privado: sus recuentos son datos del negocio.

## Inventario de solo lectura

Desde el backend del servidor actual:

```sh
node scripts/prepareFreeHosting.js --audit
```

El comando consulta recuentos, configuración de correo sin direcciones ni secretos,
integridad de las copias y diferencias de archivos locales. No inicia una copia,
no pausa la tienda, no escribe en MongoDB y no crea índices. Debe ejecutarse con
un usuario que tenga acceso de lectura a la base y a los archivos del servidor.
Su salida JSON debe guardarse de forma privada fuera del disco que se retiraría.

El inventario **no autoriza el cambio**. Devuelve código 2 cuando hay pasos
pendientes; una consulta fallida devuelve 1 sin revelar la URI. La comprobación
de archivos rechaza enlaces simbólicos dentro de los directorios inspeccionados.
El enlace raíz `uploads` del contenedor actual sí se resuelve normalmente.

Después de descargar los archivos cifrados, en un equipo con Node instalado y
el código del proyecto disponible:

```sh
node backend/scripts/prepareFreeHosting.js --inventory=/ruta/privada/inventario.json --verify-exports=/ruta/privada/copias
```

Este segundo modo no conecta a MongoDB. Comprueba que todas las copias verificadas
del inventario están presentes y conservan su tamaño y huella SHA-256. Rechaza
rutas alteradas, entradas duplicadas y enlaces simbólicos. Un resultado correcto
solo confirma los archivos descargados; no sustituye una copia reciente ni las
pruebas de correo y funcionamiento.

## Orden de ejecución del cambio

1. Completar el inventario y verificar copias guardadas fuera del servidor.
2. Preparar correo compatible y política de conservación de futuras copias;
   probarlas mientras el servicio actual permanece disponible.
3. Generar una copia reciente y restaurarla en el entorno de ensayo separado.
4. Revisar el cambio concreto de plan, disco, interrupción y recuperación. No
   eliminar el servicio ni su base. La retirada del disco elimina sus archivos;
   volver a contratar otro disco no recupera automáticamente el anterior.
5. Aplicar la versión ya probada y el cambio de alojamiento autorizado. Mantener
   exactamente la misma base, claves, URLs públicas y reglas del frontend.
6. Verificar inicio de sesión, catálogo, imágenes, una orden de prueba controlada,
   notificaciones, respaldo y recuperación tras un reinicio/despertar.
7. Revisar Billing antes de retirar la tarjeta. Los cargos ya acumulados se
   liquidan por separado; la retirada puede impedir añadir otra tarjeta durante
   el plazo indicado por Render. El propietario confirma la operación financiera.

Render Free tiene límites de uso y se suspende por inactividad. Preparar esta
opción no convierte el servicio en un alojamiento con disponibilidad permanente
ni garantiza gratuidad de proveedores externos, dominios o consumo fuera de cuota.

Referencias: [Render Free](https://render.com/docs/free),
[discos](https://render.com/docs/disks),
[envío con Gmail API](https://developers.google.com/workspace/gmail/api/guides/sending).
