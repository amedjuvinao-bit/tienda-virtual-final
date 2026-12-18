# SaaS: confirmación de pagos manuales por negocio

Segundo bloque financiero de la etapa 3, sobre `main` en `c8dce5f1`.
Reutiliza la transacción canónica de confirmación manual y el formulario existente
de Pedidos. No añade un motor de pagos paralelo ni contacta pasarelas.

## Operación admitida

Un propietario o administrador del negocio puede confirmar un pedido creado
mediante su formulario manual. Debe registrar método, referencia comprobable,
monto exacto, moneda y motivo. El formulario exige verificar el comprobante;
el servidor valida el monto y la moneda contra el pedido persistido.
La confirmación administrativa no constituye una verificación bancaria automática.

La transacción realiza conjuntamente:

1. Registrar la evidencia con el actor autorizado y la referencia del comprobante.
2. Confirmar la reserva vigente, descontar existencias y registrar salidas de venta.
3. Marcar el pago y el pedido como pagados.
4. Actualizar las estadísticas del cliente una sola vez.
5. Registrar los eventos del pago, del inventario y del cambio de estado.

Cualquier fallo revierte todos estos cambios. Repetir la misma evidencia devuelve
la confirmación original; una evidencia distinta para el mismo pedido produce
conflicto. La referencia no puede usarse en otro pedido del mismo negocio y sí
puede coincidir entre negocios. Las confirmaciones concurrentes no duplican la
venta, las estadísticas ni los movimientos.

## Aislamiento y restricciones

`POST /api/saas/tenants/:tenantId/orders/records/:id/payments/manual-confirmation`
reutiliza la ruta de Pedidos y el permiso `orders:confirm_manual_payment`.
Cada solicitud exige sesión real y pertenencia vigente. El rol global no concede
esta facultad a un miembro del negocio. La transacción también verifica el
contexto interno, la identidad y el rol del actor.

Antes de registrar una nueva evidencia, dentro de la misma transacción, se
comprueba que la sede, cliente, productos, reserva, asignaciones y existencias
correspondan al negocio y pedido autorizados. La reserva debe estar pendiente y
vigente; su relación con el pedido y sus asignaciones debe coincidir. Las
existencias se validan por producto, sede y variante. Una referencia alterada a
otro pedido, incluso del mismo negocio, se rechaza.

Los productos sin control de stock permiten registrar la venta sin fabricar
movimientos. No se admite suprimir la reserva de un pedido que ya la tiene.
Los pedidos de pasarela, con cupones o saldo a favor quedan fuera de esta
capacidad mientras se adaptan sus recursos. Cambiar directamente el estado a
pagado no sustituye esta confirmación. La cancelación de una venta pagada requiere
el futuro flujo de reembolso; no se habilita mediante el cambio genérico de estado.

`ManualPaymentConfirmation` incorpora el negocio en persistencia e índices cuando
la capacidad está activada. El arranque exige revisar los índices físicos con la
herramienta de Catálogo existente. Datos sin negocio e índices únicos globales
incompatibles requieren migración revisada; no se reasignan ni eliminan al arrancar.

## Efectos posteriores y pantalla

La confirmación guarda las etapas de factura y cumplimiento como pendientes,
con `outcomeCode=TENANT_POST_PAYMENT_NOT_READY`. No agenda su procesador global.
La respuesta informa `postCommit.status=deferred` y `scheduled=false`; la consulta
del pedido presenta la factura como diferida. Con `SAAS_AUTOMATION_ENABLED=false` no se registra una tarea adicional.
La extensión de [procesos automáticos](saas-etapa-3-procesos-automaticos.md)
añade tareas durables bloqueadas cuando se habilita expresamente; ninguna de
estas respuestas significa que exista una factura generada.

Factus, emisión y documentos oficiales, logística, correo, reembolsos y trabajos
automáticos por negocio permanecen para sus bloques correspondientes.
`commercialReady=false` se conserva. La instalación individual mantiene su
procesamiento posterior y sus índices originales.

El detalle de Pedidos habilita la pestaña «Pago manual» según la capacidad del
negocio y sus permisos. Reutiliza el formulario, monto y moneda de solo lectura,
evidencia y actualización del historial. No muestra funciones de posventa ni
promete una emisión automática. Un timeout se concilia consultando la evidencia
del pedido propio, sin repetir automáticamente el pago.

Cambiar de negocio o identidad descarta el comprobante sin guardar y cancela las
solicitudes del navegador. Una respuesta tardía no actualiza el nuevo espacio.
Cancelar una solicitud del navegador no revierte una transacción que el servidor
ya haya confirmado; al regresar al negocio debe consultarse su evidencia.

## Activación y comprobación

`SAAS_MANUAL_PAYMENTS_ENABLED=false` es el valor predeterminado y requiere
`SAAS_FINANCE_ENABLED=true` junto con los bloques anteriores. La capacidad se
prueba en bases temporales con transacciones. Render conserva Free, sin disco y
con las seis variables SaaS desactivadas; este bloque no activa el modo multinegocio
sobre Rosa Boutique ni crea recursos externos.

```sh
npm --prefix backend run test:saas-manual-payments
SAAS_MANUAL_PAYMENTS_TEST_MONGO_URI='mongodb://127.0.0.1:27017/saas_manual_payments_test_local?replicaSet=rs0' npm --prefix backend run test:saas-manual-payments-integration
npm --prefix frontend run test:tenant-catalog
npm --prefix frontend run build
```

La integración exige loopback y una base `saas_manual_payments_test_*`;
crea y elimina sus bases. Verifica HTTP con sesiones reales, registro SaaS
separado, concurrencia, replay, referencias adversas, rollback financiero y de
múltiples líneas de stock, vencimiento, permisos, índices y arranque completo.
Las pantallas se prueban con StrictMode, timeout, doble clic y cambios de negocio
e identidad. El workflow SaaS incorpora estos controles y la carga de la
capacidad dentro de la imagen Docker.

Validación local completada: 19 resultados de integración con MongoDB y backend
real, 4 de configuración y permisos, y 8 nuevos de pantalla. El conjunto de
interfaz revisado aprobó 205 pruebas; tras separar la presentación del aviso de
confirmación se aprobaron las 28 pruebas específicas afectadas y la compilación
final. Las integraciones previas mantienen 14 resultados en Finanzas, 18 en
Pedidos, 16 en Clientes y 15 en Catálogo. También aprobaron el contrato manual
individual (18), migración de índices (6), máquina de estados (9), paridad de
Order, límites modulares (12), carga CommonJS, hosting, YAML y revisión de
diferencias. La imagen Docker y los checks remotos se comprobarán al publicar
la rama; este cierre local no modifica la tienda desplegada.
