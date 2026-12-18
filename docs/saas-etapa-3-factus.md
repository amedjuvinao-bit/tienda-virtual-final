# SaaS: Factus Sandbox por negocio

Bloque de Factus de la etapa 3, sobre `main` en `82f57d4a`.
Amplía las tareas durables de pagos manuales con configuración fiscal, emisión,
conciliación y descarga por negocio. La instalación individual conserva su integración.

## Alcance

El propietario o administrador configura sus cuatro credenciales Sandbox y NIT,
verifica la empresa, consulta y elige rangos de factura y nota crédito y activa
sedes propias. Cada perfil conserva las sedes elegidas; el permiso general de
facturación de una sede por sí solo no permite emitir con este adaptador.

Los pagos manuales confirmados producen una factura de prueba por pedido. Una
factura aceptada permite solicitar una nota crédito total con motivo y confirmación
explícita; repetir la misma solicitud conserva la intención. Otro motivo produce
conflicto. No devuelve dinero ni repone inventario. PDF/XML solo se descargan tras
comprobar nuevamente el documento y su pertenencia en el proveedor.

No se habilitan Producción, notas parciales, pasarelas, reembolsos, correo, logística,
entregas ni eliminación de documentos. Los payloads usan `send_email=false`.

## Persistencia y seguridad

| Modelo | Responsabilidad |
| --- | --- |
| `TenantFactusProfile` | Versiones de configuración, credenciales cifradas, empresa, rangos y sedes propias. |
| `TenantFactusOperation` | Referencia estable, perfil y pedido originales, comprador, payload y totales congelados. |
| `ElectronicInvoice` | Documento y notas crédito del módulo de Facturación existente. |
| `TenantAutomationTask` | Reclamación exclusiva, intentos, vencimiento y recuperación por negocio. |

Ambos modelos nuevos tienen filtro e índices por negocio. El instalador registra
todos los modelos; el arranque SaaS exige verificar sus índices físicos. No migra
automáticamente datos anteriores. El contexto interno del worker no concede
facultades de administrador; obtiene un permiso nuevo del registro antes de Factus.

Las credenciales utilizan AES-256-GCM y HKDF por negocio. Los datos autenticados
incluyen negocio, versión y campo. No se aceptan textos cifrados del navegador.
Las consultas públicas excluyen claves, tokens y payloads; la auditoría enmascara
las cuatro credenciales antes de registrar tanto éxitos como errores.

Guardar crea una nueva revisión en una transacción, desactiva la anterior y exige
verificar y activar de nuevo. Las operaciones existentes conservan perfil y payload.
Una nueva contraseña solo se utiliza para operaciones anteriores si la cuenta
verificada coincide en empresa, NIT, Client ID y usuario. Cambiar de cuenta no
cambia el destino de documentos anteriores. Conservar la clave maestra y el
historial de perfiles es necesario para consultar estos documentos.

## Emisión y recuperación

Se reutilizan los cálculos, conciliación de totales, construcción del comprador y
payloads, normalización de rangos y validación de documentos del módulo existente.
No se utilizan fallbacks globales ni el procesador general de pospago.

Al preparar la operación se comprueban el pedido manual pagado, evidencia propia,
monto exacto en COP, sede seleccionada y habilitada, cliente y productos del negocio
y reserva confirmada según la política canónica. La referencia combina UUID del
negocio, tipo e ID del pedido. La operación y el documento local se reservan en una
transacción antes de enviar; HTTP nunca se realiza dentro de ella.

La única URL base es `https://api-sandbox.factus.com.co`. Se prohíben redirecciones,
se acota tiempo y tamaño de respuestas y se respeta el vencimiento del permiso
interno. No se reciben URLs desde el navegador ni `FACTUS_*` globales como respaldo.

Primero se busca la referencia exacta y se obtiene el documento completo si existe.
Antes del primer envío se comprueba el rango vigente y se marca durablemente la
intención. La vigencia usa `America/Bogota`; no se admiten rangos externos,
eliminados, inactivos, agotados, futuros o de otro documento.

La respuesta debe coincidir en referencia, empresa, comprador, total, numeración y,
para notas, factura original. Aceptar exige marca de validación e identificador
fiscal válido. Documento, pedido y tarea se confirman juntos y con reclamación
vigente; una respuesta tardía de un trabajador anterior no confirma resultados.

**Respuesta ambigua:** una vez registrada la intención no se repite automáticamente
el POST. Si Factus recibió el documento, los siguientes intentos lo recuperan por
referencia. Si no aparece, requiere revisión con el proveedor. Esto incluye una
caída entre marcar la intención y enviar: no se inventa otro payload ni referencia.
Cinco intentos dejan la tarea detenida. El reintento manual auditado solo reanuda la
consulta; no borra la intención ni permite repetir una emisión incierta.

Un documento remoto sin validar permanece enviado y se vuelve a consultar; no se
muestra como aceptado ni permite descargar un supuesto documento oficial.

## Pantalla y API

Facturación ofrece cuenta Sandbox, verificación y activación por sedes, además de
estado de tareas, reintento, nota total y PDF/XML. Las rutas fiscales globales siguen
cerradas en SaaS. Cambiar de negocio o identidad desmonta el formulario, elimina
borradores de claves, cancela peticiones y descarta respuestas tardías.

Todas las rutas usan `/api/saas/tenants/:tenantId/finance/factus` y requieren sesión,
pertenencia vigente y `billing:view`:

| Ruta | Permiso adicional | Acción |
| --- | --- | --- |
| `GET /profile`, `GET /branches` | `billing:settings` | Consultar datos seguros y sedes propias. |
| `PUT /profile` | `billing:settings` | Nueva revisión cifrada con revisión esperada. |
| `POST /verify`, `POST /activation` | `billing:settings` | Verificar o activar el perfil propio. |
| `GET /jobs` | — | Consultar hasta 50 tareas con cursor. |
| `POST /orders/:id/invoice` | `billing:create` | Conservar o registrar la tarea del pedido pagado. |
| `POST /invoices/:id/credit-note` | `billing:credit_note` | Solicitar nota total con motivo y confirmación. |
| `POST /jobs/:id/retry` | `billing:retry` | Reanudar tarea propia detenida. |
| `GET /operations/:id/pdf`, `GET /operations/:id/xml` | `billing:download` | Comprobar y descargar documento propio validado. |

Los permisos se conceden al propietario/administrador del negocio con la capacidad
habilitada; un miembro o propietario global ajeno no los adquiere. Las descargas
validan los bytes y usan adjuntos con `no-store` y `nosniff`.

## Activación y pruebas

`SAAS_FACTUS_ENABLED=false` es el valor predeterminado y permanece apagado en
`render.yaml`; exige los siete bloques anteriores. Se necesita una
`BILLING_ENCRYPTION_KEY` estable, independiente de sesión, servicio SaaS y Pagos.
El repositorio no incluye secretos. Activar el servidor no sustituye verificar y
activar el perfil propio. Guardar credenciales o verificar no emite documentos.

Antes de habilitarlo en revisión, aplicar y verificar índices con la herramienta
existente de Catálogo. Configurar una cuenta Sandbox propia, verificar empresa y
rangos, elegir sedes y comprobar factura, nota total y sus documentos. No copiar
credenciales globales ni habilitar producción automáticamente.

La suite usa MongoDB desechable con transacciones y HTTP controlado. Cubre dos
negocios, permisos, cifrado cruzado, rangos y sedes, concurrencia, respuesta perdida,
conciliación, notas totales, descarga ajena, rotación concurrente y auditoría. La
pantalla prueba identidad, aislamiento, StrictMode y confirmación expresa. La CI
comprueba también los módulos anteriores, instalador y carga en Docker.

**No se ha llamado a una cuenta real de Factus en estas pruebas.** La validación de
extremo a extremo con credenciales Sandbox propias queda pendiente para el entorno
de revisión. No se utilizan la base, pagos o documentos fiscales de producción.

Referencias oficiales del contrato:

- https://developers.factus.com.co/facturas/tipos-de-documento/estandar/
- https://developers.factus.com.co/rangos-de-numeracion/facturacion/obtener-rangos/
- https://developers.factus.com.co/empresas/ver/
- https://developers.factus.com.co/notas-credito/crear-y-validar/

El siguiente bloque financiero es adaptar pasarelas y reembolsos por negocio. La
prueba conjunta de proveedores y correo precede la operación comercial SaaS real.
