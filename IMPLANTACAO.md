# Implantação do MobiFrota

A interface é servida pelo GitHub Pages. O Apps Script autentica as solicitações e grava nas quatro abas existentes pelo serviço avançado Sheets. A conta Google é cadastrada no primeiro login bem-sucedido. Todos os usuários admitidos têm acesso geral aos registros. O proprietário controla os endereços autorizados na propriedade MOBI_EMAILS.

## Configuração

1. No projeto MobiFrota do Apps Script, preservar a versão publicada atual. Adicionar `backend/Api.gs`, atualizar `Codigo.gs` e habilitar o serviço avançado Google Sheets. Usar uma implantação de homologação apontada para uma cópia da planilha durante os testes.
2. Criar um cliente OAuth de aplicativo Web no Google Cloud. Registrar a URL HTTPS do GitHub Pages com barra final como URI de redirecionamento. Usar os escopos `openid email`.
3. Definir nas propriedades privadas do script `MOBI_CLIENT_ID`, `MOBI_CLIENT_SECRET`, `MOBI_REDIRECT`, `MOBI_CHAVE` (32 bytes aleatórios, codificados em base64url), `MOBI_EMAILS` (endereços autorizados separados por vírgula) e `MOBI_PLANILHA` (ID da planilha). As propriedades são compartilhadas pelas implantações de um projeto Apps Script. Usar um projeto separado para homologação se os valores precisarem divergir.
4. Implantar a API como app da Web, executado pelo proprietário. O transporte deve aceitar conexões sem cookie do Google, e o código da API exige uma sessão válida para os dados. O GET só retorna a identificação do serviço. Preencher o endereço `/exec` da API e o ID público do cliente em `config.js`. A implantação antiga, que apresenta a interface, é uma rota de acesso distinta.
5. Validar no navegador a autenticação, o transporte entre origens, todos os registros lidos, a gravação e o conflito de revisão na planilha de homologação. Conferir a instalação no Android e no iPhone. Depois de verificar o backup da planilha, configurar a implantação que aponta para a planilha de produção, verificar a leitura em produção e publicar o GitHub Pages.
6. O atalho de instalação do iPhone fica no menu Compartilhar do Safari, em Adicionar à Tela de Início. No Android, usar Instalar app ou Adicionar à tela inicial no menu do Chrome.

A revisão impede que uma gravação do aplicativo sobrescreva dados que mudaram desde a leitura. Alterações diretas no Google Sheets e gravações por outros projetos Apps Script não participam do bloqueio do aplicativo. A PWA guarda apenas arquivos estáticos em cache e depende de internet para consultar ou gravar registros.

## Login por e-mail e senha

O projeto Firebase MobiFrota usa o provedor E-mail/senha. O frontend recebe a chave pública Web em `config.js` e envia as credenciais diretamente ao Firebase Authentication. Nas propriedades do Apps Script, `MOBI_FIREBASE_API_KEY` e `MOBI_FIREBASE_PROJECT` vinculam a validação de sessão ao projeto correto. O Apps Script verifica a conta no Firebase, exige confirmação do e-mail e aplica a lista `MOBI_EMAILS`.

As contas autorizadas podem criar a própria senha pelo formulário. A opção Esqueci a senha envia instruções ao e-mail cadastrado. O login com Google continua disponível.
