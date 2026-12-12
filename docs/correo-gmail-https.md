# Gmail por HTTPS

La opción **Gmail con Google** usa Gmail API en lugar de SMTP. Conserva el mismo
servicio de correo que ya utilizan recuperaciones de acceso, órdenes, carritos,
recibos y facturas con sus PDF/XML. La configuración SMTP existente se conserva.
Esta preparación no cambia el plan de Render ni activa una cuenta automáticamente.

## Preparación del servidor

1. En un proyecto de Google Cloud controlado por el propietario, habilitar Gmail
   API y configurar la pantalla de consentimiento con la identidad real de la tienda.
2. Crear un cliente OAuth de tipo **Aplicación web**. Registrar como retorno la
   URL HTTPS del backend seguida de `/api/admin/mail-settings/gmail/callback`.
   No usar la dirección del frontend ni rutas proporcionadas por el navegador.
3. Guardar `GOOGLE_MAIL_CLIENT_ID` y `GOOGLE_MAIL_CLIENT_SECRET` como variables
   privadas del backend. Conservar `BACKEND_URL` y `MAIL_ENCRYPTION_KEY`.
   Nunca poner secretos ni tokens en variables `VITE_*`, Git o mensajes de chat.
4. Revisar el estado de publicación y los requisitos de verificación de Google
   antes de declarar lista una conexión permanente. En aplicaciones externas con
   estado **Testing**, el permiso Gmail emite refresh tokens que vencen a los
   siete días. No dejar una tienda entregada dependiendo de ese estado de prueba.

Se solicitan `openid`, `email` y `gmail.send`: identificar el remitente y enviar
mensajes. No se solicitan permisos de lectura de la bandeja. El backend valida
firma, audiencia, vigencia, nonce, email verificado y correspondencia exacta con
el remitente guardado; los alias de envío no están incluidos en esta versión.

## Conexión desde el panel

1. Mantener la opción SMTP actual mientras se prepara la autorización.
2. En **Configuración → Correo → Acceso**, pulsar **Conectar Gmail**.
3. El propietario elige y autoriza en Google el mismo correo guardado como remitente.
   Cancelar o elegir otra cuenta no sustituye el acceso guardado.
4. Volver al panel y pulsar **Recargar conexión**. Conectar Google mientras SMTP
   sigue seleccionado conserva los envíos actuales.
5. Cuando se pueda completar la comprobación, seleccionar **Gmail con Google** y
   guardar. Esto deja desactivado el nuevo transporte hasta probarlo.
6. En **Comprobar**, enviar una prueba al destinatario autorizado, comprobar que
   llegó y activar los correos. Verificar también un comprobante con adjuntos.

Las pruebas automáticas usan mensajes y cuentas simuladas. No equivalen a la
recepción de un mensaje real de Google, ni autorizan un envío a clientes.

## Protección y recuperación

- Los secretos de conexión y renovación permanecen cifrados en MongoDB, fuera
  del disco de Render. No se devuelven al frontend ni a los informes del inventario.
- El enlace de inicio y el estado OAuth son de un solo uso y vencen en diez
  minutos. El retorno exige una cookie HttpOnly de ese navegador y PKCE.
- Un cambio concurrente en los ajustes impide instalar una autorización anterior.
- La renovación usa la biblioteca oficial `google-auth-library` compatible con
  Node 20. El envío HTTPS tiene tiempo límite, destino fijo y no sigue redirecciones.
- No se repite un envío automáticamente mediante SMTP si Google no confirma la
  respuesta. Ante un resultado incierto, revisar antes de reenviar.
- **Desconectar Gmail de la tienda** elimina el acceso guardado de esta tienda;
  si Gmail API estaba seleccionado, desactiva los envíos. Para revocar además el
  consentimiento en Google, usar la configuración de conexiones de la cuenta de Google.
- Cambiar las credenciales del cliente o la URL del backend exige volver a
  conectar y probar. Para volver a SMTP, conservar su clave, seleccionar el
  proveedor anterior, guardar, probar y activar en un alojamiento compatible.

Referencias oficiales: [Gmail API](https://developers.google.com/workspace/gmail/api/guides/sending),
[OAuth de servidor](https://developers.google.com/identity/protocols/oauth2/web-server),
[caducidad del permiso](https://developers.google.com/identity/protocols/oauth2#expiration),
[límites de Render Free](https://render.com/docs/free).
