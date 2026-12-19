# Asistente de configuración inicial

La etapa 3 incorpora **Configuración → Preparar tienda** para el propietario de
una instalación independiente con perfil `clean`. En el primer ingreso al panel
se abre la guía; después se puede continuar desde el menú o el aviso de los
módulos. Se respetan el acceso, el cambio de contraseña y la política de 2FA
existentes. Los demás perfiles y las tiendas heredadas conservan sus accesos.

## Recorrido

| Paso | Formulario existente | Comprobación del servidor |
| --- | --- | --- |
| Empresa | Configuración → Tienda | Validaciones actuales de identidad, contacto y ubicación. |
| Apariencia | Apariencia | Primera revisión del diseño guardada. |
| Catálogo | Productos | Categoría activa y producto activo, visible y vinculado a una categoría activa. |
| Pagos | Configuración → Pagos | Medio activo con sus campos requeridos completos. Una pasarela en sandbox queda **En pruebas** y no cuenta como completa. |
| Envíos | Configuración → Envíos | Decisión de tarifas guardada, reglas válidas y ubicación de origen completa. Se admite desactivar tarifas si esa es la decisión guardada del negocio. |
| Correo | Configuración → Correo | Configuración actual válida, prueba vigente y envío activado según el módulo de correo. |

Los formularios originales conservan sus botones y validaciones. La guía no
duplica datos, guarda credenciales, envía correos, ejecuta conexiones de prueba
ni activa integraciones. El propietario guarda cada módulo y vuelve a la guía
para comprobarlo. Abrir un paso no lo completa. Guardar Apariencia indica que
hay una versión del diseño; la revisión visual y comercial corresponde al cierre.

## Progreso y acceso

`GET /api/admin/store-setup` consulta las fuentes existentes sin crear documentos.
Devuelve únicamente identificadores de pasos, comprobaciones, estados y avance.
No devuelve configuraciones, credenciales ni datos de contacto.

`PUT /api/admin/store-setup` acepta exclusivamente `currentStep` y `revision`.
Conserva la navegación en `SiteSettings.storeSetup`, oculto en las respuestas
generales y públicas. La actualización compara la revisión e incrementa su
contador; otra sesión con una revisión antigua recibe 409. No altera revisiones,
fechas ni campos de los módulos comerciales. No crea documentos por `upsert`.
Las rutas del asistente requieren sesión de propietario; el guardado se registra en la
auditoría administrativa. El estado de los pasos se calcula de nuevo al regresar
o pulsar **Actualizar avance**.

## Estado de preparación

Las instalaciones nuevas publican `storefrontStatus: preparing` y muestran una
portada de preparación en las rutas de la tienda, incluido checkout. El panel y
la vista previa existente siguen disponibles. En modo `STORE_INSTANCE_MODE=fresh`
el servidor rechaza nuevas órdenes públicas y solicitudes de inicio de pago
Wompi/PayU con 503 `STORE_PREPARING`. Los webhooks, la administración y las
consultas mantienen su comportamiento.

Completar los seis pasos **no abre la tienda automáticamente**. El propietario
revisa su configuración, marca la confirmación y pulsa **Abrir mi tienda**.
`POST /api/admin/store-setup/open` acepta únicamente `confirmOpen: true` y una
`revision` vigente. Vuelve a comprobar los seis pasos dentro de una transacción;
rechaza configuración incompleta (422), revisión desactualizada (409) o falta de
confirmación (400). El acceso es exclusivo del propietario y queda auditado.

La apertura guarda `publicationStatus`, `openedAt` y `openedBy` dentro del
subdocumento privado `storeSetup`, incrementando su revisión. La respuesta pública
solo indica `storefrontStatus: open`: nunca muestra quién abrió, su fecha o el
progreso privado. Recargar el panel o repetir el instalador conserva la apertura.
Repetir la solicitud con la revisión vigente devuelve el estado sin otra escritura.

Las nuevas compras consultan la apertura persistida; una consulta fallida conserva
el bloqueo. Las tiendas heredadas no hacen esta consulta ni cambian su operación.
Después de abrir, el propietario sigue administrando productos y ajustes mediante
los módulos existentes. Cambiar un ajuste no vuelve a cerrar automáticamente la tienda.

La infraestructura de cada nueva instancia y las comprobaciones reales de los
proveedores deben completarse antes de su entrega.
El recuento de configuración no certifica stock disponible, operación fiscal,
entregabilidad futura, aprobación de pasarelas ni la revisión comercial final.

## Verificación

```sh
npm --prefix backend run test:store-setup
npm --prefix frontend run test:store-setup
npm --prefix frontend run test:e2e:store-setup
```

La prueba de navegador usa respuestas simuladas y el código real de la aplicación;
revisa escritorio, tableta y móviles de 390 y 320 píxeles, recuperación del paso,
entrada al formulario existente, bloqueo visual de checkout, confirmación explícita
de apertura y recuperación del estado abierto tras recargar.

El workflow `installation-ci.yml` también ejecuta el recorrido sobre MongoDB
desechable dentro de `test:store-installation-integration`: consulta sin escrituras,
persistencia, concurrencia, ocultación del progreso, coherencia del catálogo, apertura concurrente del propietario y
repetición del instalador sin modificar datos. Requiere el MongoDB local de pruebas
ya definido para la instalación; no usa una tienda real.
