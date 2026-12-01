function doGet() {
  return json_({ok:true, servico:'MobiFrota', versao:1});
}

function doPost(e) {
  try {
    const corpo = e?.postData?.contents;
    if (!corpo || corpo.length > 10000000) throw erroApi_('PEDIDO', 'Solicitação inválida.');
    let pedido;
    try { pedido = JSON.parse(corpo); } catch (_) { throw erroApi_('PEDIDO', 'Solicitação inválida.'); }
    if (!pedido || typeof pedido !== 'object') throw erroApi_('PEDIDO', 'Solicitação inválida.');
    const props = PropertiesService.getScriptProperties();
    if (pedido.acao === 'entrar') return json_({ok:true, valor:entrar_(pedido, props)});
    if (pedido.acao === 'entrarSenha') return json_({ok:true, valor:entrarSenha_(pedido, props)});
    verificarSessao_(pedido.sessao, props);
    if (pedido.acao === 'ler') return json_({ok:true, valor:lerMobiFrota_()});
    if (pedido.acao === 'escrever') {
      return json_({ok:true, valor:escreverMobiFrota_(pedido.rev, pedido.dados, pedido.exclusao)});
    }
    throw erroApi_('PEDIDO', 'Operação inválida.');
  } catch (erro) {
    return json_({ok:false, codigo:erro.codigo || 'API', erro:erro.codigo ? erro.message : 'Não foi possível concluir a operação na planilha.'});
  }
}

function json_(valor) {
  return ContentService.createTextOutput(JSON.stringify(valor)).setMimeType(ContentService.MimeType.JSON);
}

function erroApi_(codigo, mensagem) {
  return Object.assign(new Error(mensagem), {codigo});
}

function permitido_(email, props) {
  return Boolean(email && (props.getProperty('MOBI_EMAILS') || '').split(/[\s,;]+/)
    .some(item => item.toLowerCase() === email.toLowerCase()));
}

function assinar_(texto, props) {
  const chave = props.getProperty('MOBI_CHAVE');
  if (!chave || chave.length < 43) throw erroApi_('CONFIG', 'A autenticação ainda precisa ser configurada.');
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(texto, chave)).replace(/=+$/, '');
}

function entrar_(pedido, props) {
  const clientId = props.getProperty('MOBI_CLIENT_ID');
  const clientSecret = props.getProperty('MOBI_CLIENT_SECRET');
  const redirect = props.getProperty('MOBI_REDIRECT');
  if (!clientId || !clientSecret || !redirect) throw erroApi_('CONFIG', 'A autenticação ainda precisa ser configurada.');
  if (typeof pedido.codigo !== 'string' || pedido.codigo.length > 2048 ||
      typeof pedido.verifier !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(pedido.verifier)) {
    throw erroApi_('PEDIDO', 'Login inválido.');
  }
  const token = UrlFetchApp.fetch('https://oauth2.googleapis.com/token', {
    method:'post', muteHttpExceptions:true, payload:{
      code:pedido.codigo, code_verifier:pedido.verifier, grant_type:'authorization_code',
      client_id:clientId, client_secret:clientSecret, redirect_uri:redirect
    }
  });
  if (token.getResponseCode() !== 200) throw erroApi_('LOGIN', 'Login expirado. Tente novamente.');
  const acesso = JSON.parse(token.getContentText()).access_token;
  const resposta = UrlFetchApp.fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers:{Authorization:'Bearer ' + acesso}, muteHttpExceptions:true
  });
  if (resposta.getResponseCode() !== 200) throw erroApi_('LOGIN', 'Não foi possível verificar a conta Google.');
  const conta = JSON.parse(resposta.getContentText());
  if (conta.email_verified !== true || !conta.sub || !permitido_(conta.email, props)) {
    throw erroApi_('ACESSO', 'Esta conta Google ainda não tem acesso ao MobiFrota.');
  }
  return criarSessao_(conta, props);
}

function entrarSenha_(pedido, props) {
  const chave = props.getProperty('MOBI_FIREBASE_API_KEY');
  const projeto = props.getProperty('MOBI_FIREBASE_PROJECT');
  if (!chave || !projeto) throw erroApi_('CONFIG', 'O acesso por senha ainda não está configurado.');
  const idToken = pedido.idToken;
  const loginInvalido = () => erroApi_('LOGIN', 'Não foi possível confirmar o login.');
  if (typeof idToken !== 'string' || idToken.length > 8192 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(idToken)) {
    throw loginInvalido();
  }
  let claims;
  try {
    const bytes = Utilities.base64DecodeWebSafe(idToken.split('.')[1]);
    claims = JSON.parse(Utilities.newBlob(bytes).getDataAsString());
  } catch (_) { throw loginInvalido(); }
  if (claims?.aud !== projeto || claims.iss !== 'https://securetoken.google.com/' + projeto || claims.firebase?.sign_in_provider !== 'password') {
    throw loginInvalido();
  }
  const resposta = UrlFetchApp.fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + encodeURIComponent(chave), {
    method:'post', contentType:'application/json', payload:JSON.stringify({idToken}), muteHttpExceptions:true
  });
  if (resposta.getResponseCode() !== 200) throw loginInvalido();
  const conta = JSON.parse(resposta.getContentText()).users?.[0];
  if (!conta?.localId || conta.localId !== claims.sub || conta.disabled || !permitido_(conta.email, props)) {
    throw erroApi_('ACESSO', 'Esta conta ainda não tem acesso ao MobiFrota.');
  }
  if (conta.emailVerified !== true) throw erroApi_('VERIFICAR_EMAIL', 'Confirme seu e-mail antes de entrar.');
  return criarSessao_({sub:'firebase_' + conta.localId, email:conta.email}, props);
}

function criarSessao_(conta, props) {
  const texto = Utilities.base64EncodeWebSafe(JSON.stringify({
    sub:conta.sub, email:conta.email, exp:Date.now() + 3600000
  }), Utilities.Charset.UTF_8).replace(/=+$/, '');
  const sessao = texto + '.' + assinar_(texto, props);
  comBloqueio_(() => {
    const cadastro = 'MOBI_USUARIO_' + conta.sub;
    if (!props.getProperty(cadastro)) props.setProperty(cadastro, JSON.stringify({email:conta.email, criadoEm:new Date().toISOString()}));
  });
  return sessao;
}

function verificarSessao_(sessao, props) {
  const invalida = () => erroApi_('SESSAO', 'Sessão expirada. Entre novamente.');
  if (typeof sessao !== 'string' || !/^[\w-]{1,2048}\.[\w-]{43}$/.test(sessao)) throw invalida();
  const [texto, assinatura] = sessao.split('.');
  const esperada = assinar_(texto, props);
  let diferente = 0;
  for (let i = 0; i < esperada.length; i++) diferente |= esperada.charCodeAt(i) ^ assinatura.charCodeAt(i);
  if (diferente) throw invalida();
  const conta = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(texto)).getDataAsString());
  if (!conta.sub || !(conta.exp > Date.now()) || !permitido_(conta.email, props)) throw invalida();
}
