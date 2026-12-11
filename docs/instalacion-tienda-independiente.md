# Instalación independiente de una tienda

Este procedimiento prepara una tienda nueva con el mismo código y su propia base
MongoDB, propietario, servicios, archivos y claves. No migra datos ni cambia una
tienda existente. El asistente visual de configuración y la apertura comercial
se trabajan en las etapas posteriores. El recorrido del asistente se documenta en
[Configuración inicial](asistente-configuracion-inicial.md).

## Preparación

- Usar una versión aprobada del repositorio y una base MongoDB completamente
  vacía, con usuario limitado a esa base. Se requieren transacciones: Atlas o un
  replica set. El nombre de la base debe estar explícito en la URI.
- La nueva instancia usa `STORE_INSTANCE_MODE=fresh`, un `STORE_INSTANCE_ID`
  exclusivo (por ejemplo `nueva-tienda`) y `STORE_DATABASE_NAME` (por ejemplo
  `nueva_tienda`). Las tiendas existentes conservan el modo heredado por defecto.
- Configurar `MONGO_URI` mediante el gestor de secretos. Los alias de conexión no
  deben contener destinos diferentes. No copiar un `.env` de otra tienda.
- Preparar `ADMIN_OWNER_USERNAME`, `ADMIN_OWNER_EMAIL` y `ADMIN_OWNER_PASSWORD`
  como variables temporales del proceso de instalación. La contraseña cumple la
  política del panel: mínimo 10 caracteres, mayúscula, minúscula, número y símbolo.
  No pasarlas como argumentos ni guardarlas en Git, archivos públicos o registros.
- Ejecutar el instalador antes de iniciar el servidor contra esa base. En modo
  `fresh`, el servidor no abre el puerto HTTP hasta encontrar la instalación
  finalizada y coincidente. No ejecutar los antiguos scripts de demostración.

## Revisar, instalar y verificar

Desde la raíz del repositorio, con las variables de destino ya configuradas:

```sh
npm --prefix backend run store:install -- --store=nueva-tienda --database=nueva_tienda
```

El comando anterior solo consulta: muestra si el destino está vacío, si soporta
transacciones y cuántas colecciones e índices requiere. No crea documentos ni
colecciones. Para aplicar exactamente ese destino:

```sh
npm --prefix backend run store:install -- --store=nueva-tienda --database=nueva_tienda --apply
npm --prefix backend run store:install -- --store=nueva-tienda --database=nueva_tienda --verify
```

Se puede ejecutar desde un checkout de la versión aprobada o una tarea aislada
con la imagen de producción. `scripts/installStore.js` está incluido en esa
imagen. No se ejecuta automáticamente durante el build ni al arrancar el servidor.

La instalación crea únicamente:

- Índices declarados por los modelos de la aplicación, incluidos los únicos y TTL.
- Roles del sistema y una sede principal sin dirección ni contacto comercial.
- Un propietario con contraseña cifrada, cambio de contraseña obligatorio y correo
  pendiente de verificación. El acceso conserva la política existente de 2FA.
- Ajustes con identidad, menús, redes, imágenes y contenido comercial vacíos.
  Secciones y footer desactivados; pagos externos y facturación electrónica sin activar.
- Catálogo técnico de países y municipios/departamentos de Colombia procedente
  de los datos versionados de la aplicación.

Productos, categorías comerciales, clientes, pedidos, inventario, cupones,
suscriptores y conexiones externas quedan sin registros. Las páginas técnicas
como carrito y checkout se crean bajo demanda. Las páginas del negocio anterior
no se generan en las instalaciones limpias.

Al terminar, retirar las variables temporales `ADMIN_OWNER_*` del proceso/servicio.
El propietario cambia su contraseña en el primer acceso mediante el flujo del
panel existente. No se envía correo ni se valida una dirección por el solo hecho
de haberla indicado en el instalador.

## Repetición, errores y concurrencia

La base conserva un registro técnico en `_store_installations`.

- Una instalación finalizada se verifica sin escrituras al repetir el comando;
  no se cambian contraseñas, permisos, estados ni ajustes del administrador.
- Una base con cualquier dato previo o con otra identidad se rechaza. No hay
  opciones de borrado, conversión ni reparación automática de datos existentes.
- Un bloqueo impide dos instalaciones simultáneas. Los datos iniciales y el
  estado final se guardan en una sola transacción.
- Un error controlado revierte los datos iniciales. Pueden quedar colecciones e
  índices vacíos y el registro `failed`; repetir el mismo comando es seguro si
  sigue sin haber datos. No se eliminan índices ni colecciones.
- Si el proceso muere y queda `running`, se bloquea una nueva ejecución. Un
  operador debe revisar el proceso y el destino antes de recuperar esa base.
- Si faltan índices en una instalación finalizada, `--verify` falla. El instalador
  no sustituye las migraciones de una tienda en operación. Cambios de versión del
  esquema requieren su proceso de actualización, no volver a sembrar usuarios.

## Configuración de despliegue por tienda

El archivo `render.yaml` de Rosa Boutique conserva su configuración. El generador
produce un Blueprint separado a partir de él, sin copiar valores secretos:

```sh
node deploy/create-store-blueprint.mjs --name=nueva-tienda --database=nueva_tienda --api-origin=https://api.nueva-tienda.example --branch=release/version-aprobada
```

El resultado se escribe a la salida estándar para revisarlo y guardarlo en la
configuración de esa instalación. Usar el origen HTTPS real que se confirmará en
la etapa de infraestructura; el dominio de ejemplo no es un servicio funcional.
El comando no crea recursos ni publica cambios.

El Blueprint generado asigna nombres propios a los dos servicios y al disco,
configura los identificadores de instalación y apunta `/api/*` y `/uploads/*` a
la nueva API. Mantiene las peticiones del navegador bajo el origen del frontend.
Desactiva despliegues automáticos para administrar actualizaciones por versión.
`ALLOW_LEGACY_ADMIN_AUTH=false` y la carpeta de medios pertenece a la nueva tienda.

Crear claves JWT, cifrado, auditoría y respaldo distintas para cada instalación.
Usar cuenta de medios propia o credenciales/carpeta aisladas, SMTP, proveedores de
pago, facturación, transporte y redes del nuevo negocio. `BACKUP_DB_NAME` debe
coincidir con la base de esa tienda; su destino de restauración también debe ser
independiente. El modo `fresh` evita copiar los uploads heredados al disco nuevo.

Referencias: [Blueprints de Render](https://render.com/docs/blueprint-spec) e
[índices parciales de MongoDB](https://www.mongodb.com/docs/v7.0/core/index-partial/).

## Validación automatizada

```sh
npm --prefix backend run test:store-installation
npm --prefix frontend run test:store-installation
node --test deploy/create-store-blueprint.test.mjs
```

La prueba de integración requiere `STORE_INSTALLATION_TEST_MONGO_URI` en un
replica set local y un nombre que empiece por `store_installation_test_`.
Solo crea y elimina bases desechables derivadas de ese prefijo. Comprueba índices
físicos, base ocupada, primer propietario, ausencia de datos comerciales,
concurrencia, rollback y conservación de ajustes/contraseñas al repetir.
El workflow `installation-ci.yml` la ejecuta con un MongoDB desechable.
