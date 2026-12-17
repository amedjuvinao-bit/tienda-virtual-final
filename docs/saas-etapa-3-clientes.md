# SaaS: Clientes por negocio

Segundo bloque de la etapa 3, sobre `646cae5` (Productos e Inventario).
Conserva las reglas y pantallas de Clientes, CRM y privacidad existentes.

## Datos y autorización

Las rutas comienzan en `/api/saas/tenants/:tenantId/customers` y validan una
sesión administrativa real y la pertenencia vigente al negocio. El contenido
del navegador no puede elegir propietario, permisos ni contexto de datos.

| Ruta relativa | Función |
| --- | --- |
| GET `/context` | Perfil autorizado y estado de preparación. |
| POST `/initialize` | Preparar el espacio comercial si aún no existe; conserva la transacción e idempotencia del bloque anterior. |
| `/records` | Directorio, ficha, búsqueda, creación y actualización de Clientes. |
| `/records/segments/saved` | Segmentos personales separados por negocio y usuario. |
| `/records/:id/privacy`, `/audit`, `/export` | Privacidad, trazabilidad y exportación con sus permisos existentes. |
| POST `/records/:id/consent`, `/anonymize` | Consentimientos y anonimización sujeta a confirmación y conservación. |
| `/records/subscriptions` | Suscripciones y evidencias del negocio. |
| `/follow-ups` | Cola CRM, responsables, seguimientos y resultados. |
| GET `/branches` | Sedes propias disponibles para Clientes. |

Propietario y administrador reciben los permisos del módulo Clientes. El
miembro consulta con datos sensibles enmascarados y no puede modificar fichas o seguimientos, exportar
expedientes, cambiar consentimientos ni anonimizar. Ser propietario de un
negocio no concede permisos implícitos sobre módulos pendientes de adaptación.
La política de autorización de la tienda individual permanece igual.

`Customer`, `CustomerFollowUp`, `CustomerAuditEvent`, `Subscriber`,
`NewsletterConsentEvent` y las preferencias personales requieren contexto de
negocio en los métodos de persistencia revisados. `Cart` también queda acotado
para los filtros relacionados de Clientes; sus rutas de escritura siguen
cerradas. Las lecturas relacionadas de pedidos usan el aislamiento del bloque
anterior. La ficha 360 declara sin acceso las áreas comerciales aún pendientes
de adaptación, sin consultar sus colecciones globales.

Los índices únicos incluyen el negocio. Una misma persona puede existir con
el mismo correo, documento o teléfono en distintos negocios; los duplicados
dentro del mismo negocio conservan sus restricciones y respuesta de conflicto.
No se convierten ni reasignan datos existentes automáticamente.

## Responsables y preferencias

La identidad administrativa es global. El servicio SaaS ofrece un directorio
interno firmado de pertenencias activas, limitado a 100 usuarios y autorizado
por negocio. El núcleo solo resuelve las identidades incluidas en ese directorio
durante las solicitudes de Clientes. No enumera administradores ajenos ni
expone sus sedes globales. Las respuestas CRM muestran el rol y las sedes del
negocio seleccionado. La pertenencia se verifica de nuevo en cada solicitud.

Los segmentos ya no se escriben en la identidad global cuando se utiliza SaaS.
`tenant_customer_preferences` conserva las mismas estructuras con unicidad por
negocio y usuario, y control de concurrencia. Consultar segmentos vacíos no crea
un registro. La tienda individual sigue utilizando sus preferencias actuales.

## Consentimientos y auditoría

El registro administrativo mantiene la transacción original entre Cliente,
suscripción y evidencia. El mismo correo en otro negocio no se actualiza. El
comprobador de correo verifica el índice compuesto existente y nunca crea un
índice único global dentro de una solicitud SaaS. El plan del catálogo incorpora
los modelos nuevos cuando Clientes está habilitado.

La auditoría de Clientes conserva su carácter inmutable y añade el negocio a la
huella de los nuevos eventos SaaS. Se rechazan también mutaciones masivas de esa
auditoría. Las comprobaciones de eventos anteriores sin `tenantId` mantienen
su formato de huella. Las rutas conservan la evidencia y la política existente
de conservación antes de permitir anonimizar.

Este bloque no envía campañas o correos, no habilita la verificación pública de
suscripciones y no abre checkout, pagos, facturación ni webhooks.

## Interfaz y activación

La pantalla de Clientes acepta `tenantId`, igual que Productos e Inventario.
Las APIs se construyen por instancia; no hay un negocio activo mutable global.
El proveedor consulta el contexto antes de mostrar la pantalla. Cambiar de
negocio cancela las solicitudes y desmonta formularios, búsquedas y modales.
Un fallo de contexto no utiliza las rutas de la tienda individual.

La selección de negocio y el registro público siguen correspondiendo a la
etapa 4. El flujo completo de navegación deberá suministrar el mismo contexto
a sus pantallas. Omitir `tenantId` conserva la tienda individual.

`SAAS_CUSTOMERS_ENABLED=false` es el valor predeterminado. Activarlo exige
`SAAS_ENABLED=true`, `SAAS_CATALOG_ENABLED=true`, servicio SaaS actualizado,
MongoDB con transacciones y revisión de datos e índices mediante
`manageTenantCatalogIndexes.js --plan/--apply/--verify`. El arranque bloquea datos
sin asignar e índices globales incompatibles. No activar sobre la tienda actual
pendiente de migración. La integración conserva los servicios existentes de
Render Free; `render.yaml` declara ese plan, retira la propuesta de disco y
mantiene explícitamente desactivadas las tres variables SaaS. No crea recursos
ni activa el servicio SaaS en producción. CI rechaza volver a proponer un plan
de pago, un disco o la activación incompleta en este Blueprint.

## Verificación

```sh
npm --prefix backend run test:saas-customers
SAAS_CUSTOMERS_TEST_MONGO_URI='mongodb://127.0.0.1:27017/saas_customers_test_local?replicaSet=rs0' npm --prefix backend run test:saas-customers-integration
npm --prefix frontend run test:tenant-catalog
npm --prefix frontend run build
```

La integración solo acepta MongoDB loopback y nombres `saas_customers_test_*`.
Trabaja con bases generadas y eliminadas al finalizar, dos servicios HTTP,
sesiones reales y dos negocios. Verifica identidades repetidas, referencias
ajenas, roles, segmentos, seguimientos, suscripciones, reversión transaccional,
enlaces de pedidos y carritos, huellas de auditoría, exportación, conservación,
anonimización, revocación y arranque real con las rutas globales bloqueadas.

Las pruebas del panel comprueban rutas por negocio, suscripciones, cancelación
de respuestas tardías, cambio de pantalla y permisos. El workflow SaaS incorpora
los tests de este bloque y la carga de su router dentro de la imagen comercial.
La ejecución remota se realiza al publicar la rama y no despliega servicios.

Validación local: 27 resultados nuevos aprobados (16 de integración incluyendo
la prueba principal, 4 de configuración y directorio, y 7 del cliente/panel).
También pasaron las 32 pruebas existentes del módulo Clientes en el frontend,
las 11 pruebas previas del contexto de catálogo, las cuatro etapas de Clientes
del backend, consentimiento y consulta de suscripciones, instalación real,
autenticación, sesiones, propagación de permisos, aciclicidad CommonJS y
compilación del frontend. La integración anterior de Productos e Inventario
conserva sus 15 resultados aprobados.

La selección de responsables utiliza la pertenencia SaaS también cuando el rol
de la identidad global es distinto. Los formularios de inventario respetan las
sedes deshabilitadas desde el primer render y adoptan la configuración actual
al cargarla. La prueba Docker informa la línea de una comprobación fallida sin
imprimir credenciales; mantiene sus verificaciones de respaldo y restauración.
