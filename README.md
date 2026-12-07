# Gestão de Auditoria — hospedagem própria (Vercel + Redis)

A mesma ferramenta do claude.ai, adaptada para rodar na sua conta da Vercel, com os dados num Redis (Upstash) conectado pela própria Vercel. Não há Supabase nem outro serviço externo de banco.

| Parte | Onde roda |
|---|---|
| Telas (`public/index.html`) | Vercel (site estático) |
| Banco de dados | Redis (Upstash), conectado em **Storage** na Vercel |
| Login, equipe e permissões | Funções `api/` da Vercel (senha por pessoa, sessão em cookie seguro) |
| Atualização entre usuários | A página consulta mudanças a cada 30 s, só com a aba aberta e visível |
| Outlook e Teams (Caixa de entrada) | Microsoft Graph, com o login Microsoft de quem clica em "Conectar Microsoft" |
| Slack (Caixa de entrada) | Função `api/slack.js`, com o token guardado só no servidor |
| PDFs anexos | `public/anexos/` |

O arquivo `public/shim.js` faz a ponte: a página continua chamando `window.claude.use("db" | "user" | "mcp")`, e o shim responde usando as funções `api/`, o Microsoft Graph e `/api/slack`.

## Estrutura

```
public/index.html     a ferramenta
public/shim.js        ponte: login, banco, equipe, Microsoft e Slack
public/anexos/*.pdf   anexos do Passo a passo
api/_lib.js           acesso ao Redis, senhas e sessão
api/auth.js           entrar, sair, trocar senha
api/membros.js        equipe e papéis (só o dono altera)
api/db.js             leitura, gravação, importação e feed de mudanças
api/config.js         diz à página se Microsoft e Slack estão configurados
api/slack.js          leitura dos canais do Slack
api/portalid.js       transforma as novidades do portal da ID Corretora em tarefas (aba Portal ID)
vercel.json, package.json, .env.example, .gitignore
```

Os dados exportados do claude.ai (`dados/docs.json` e `dados/cofre.json`) **não ficam no repositório**: o `cofre.json` tem senhas em texto aberto. Eles vêm num pacote separado.

---

## Passo 1 — Criar o projeto na Vercel

1. Na Vercel: **Add New → Project → Import** este repositório.
2. Framework Preset: **Other**. Não precisa de comando de build nem de instalar pacotes.
3. Faça o primeiro deploy (vai abrir, mas ainda sem banco).

## Passo 2 — Conectar o Redis

1. No projeto da Vercel: **Storage → Create Database → Upstash for Redis** (ou Marketplace → Upstash → Redis).
2. Região: a mais próxima (ex.: `São Paulo` / `us-east-1`). Plano **Free** atende.
3. **Connect Project** a este projeto. A Vercel cria sozinha as variáveis `KV_REST_API_URL` e `KV_REST_API_TOKEN`.

## Passo 3 — Variáveis de ambiente

Em **Settings → Environment Variables** (Production), cadastre (modelo em `.env.example`):

| Variável | Valor |
|---|---|
| `SESSION_SECRET` | texto aleatório com 32+ caracteres. Se trocar, todos precisam entrar de novo |
| `ADMIN_EMAIL` | `matheus@denvercontabil.com.br` |
| `ADMIN_SENHA` | senha inicial do dono (8+ caracteres); só vale no primeiro login |
| `ADMIN_NOME` | `Matheus Bortolansa` |
| `MONDAY_TOKEN` | opcional, Passo 8 (sincronização com o Monday) |
| `MS_CLIENT_ID`, `MS_TENANT_ID` | opcional, Passo 6 |
| `SLACK_TOKEN` | opcional, Passo 7 |
| `SLACK_CANAIS` | `C08BRNPQGSE,C08CMGGLDUN,C0697HS2KS8,C08BKLUSUM9` |

Depois de salvar, faça **Redeploy**.

## Passo 4 — Primeiro acesso e importação dos dados

1. Abra o endereço da Vercel e entre com `ADMIN_EMAIL` e `ADMIN_SENHA`. Esse primeiro login cria você como **dono** (só acontece enquanto não há nenhum membro).
2. Com a base vazia, a **Visão geral** já mostra a área de importação (também fica em **Configurações → Dados e sincronização**). Arraste `docs.json` e `cofre.json` do pacote de dados, ou clique e escolha os dois. O progresso aparece na hora, ali e no cartão da barra lateral (esperado: 506 registros). Importar de novo não duplica, mas substitui os registros pelo conteúdo do arquivo.
3. **Apague o pacote de dados do seu computador** depois de conferir.
4. Opcional: depois do primeiro login, você pode apagar `ADMIN_SENHA` da Vercel.

## Passo 5 — Cadastrar a equipe

Em **Configurações → Equipe e acessos → Adicionar usuário** (ou **Equipe → Cadastrar novo usuário**): nome, e-mail e papel. A senha provisória já vem gerada, e ao salvar aparece uma mensagem pronta para copiar e enviar à pessoa. Na primeira entrada, ela é obrigada a trocar a senha.

Papéis:
- **leitor**: só visualiza; não vê "Senhas e logins".
- **contribuidor**: edita tudo e vê "Senhas e logins".
- **dono**: tudo, e administra a equipe.

**Acesso às abas** (só o dono): em **Equipe → Acesso às abas**, escolha quais abas do site cada usuário vê. Exemplo: um usuário do time de Contabilidade só com "Minhas pendências". O mesmo controle aparece ao cadastrar um usuário novo.
- Quem não tem a aba não a vê no menu, não consegue abri-la por link, e o servidor não entrega os dados dela:
  - Caixa de entrada → e-mails e o Slack;
  - Controles internos → contatos e senhas;
  - Visão geral e fundos → histórico dos fundos, gravação nos fundos e sincronização com o Monday;
  - Portal ID → tarefas e atualização do portal;
  - Pendências internas → pendências e arquivos.
- "Minhas pendências" inclui as pendências internas da área da pessoa, com check, comentários e anexos, e as tarefas do Portal ID atribuídas a ela.
- Configurações (senha e tema) fica sempre disponível. O dono vê sempre todas as abas.
- A mudança vale quando a pessoa abrir ou recarregar o site (até 30 s para valer em todo o servidor).

Esqueceu a senha? O dono clica em **Redefinir senha** na lista de pessoas. Na mesma lista o dono troca o papel ou remove o acesso.

## Passo 6 — Microsoft (Outlook e Teams na Caixa de entrada)

Peça ao TI para registrar um aplicativo no **Microsoft Entra ID** (portal.azure.com → App registrations → New registration):

1. Tipo de plataforma **Single-page application (SPA)**, Redirect URI = endereço da Vercel com barra no final (ex.: `https://denver-pbc.vercel.app/`).
2. **API permissions → Microsoft Graph → Delegated**: `User.Read`, `Mail.Read`, `Mail.Read.Shared`, `Chat.Read` → **Grant admin consent**.
3. Anote o **Application (client) ID** → `MS_CLIENT_ID` e o **Directory (tenant) ID** → `MS_TENANT_ID`. Não precisa de client secret.

Redeploy. Na ferramenta, vá em **Configurações → Integrações → Conectar conta Microsoft** (o acesso dura cerca de 1 hora e é renovado sozinho enquanto a sessão Microsoft estiver ativa).

Quem clicar em "Buscar novidades" precisa ter acesso à caixa compartilhada **auditoriafundos@denvercontabil.com.br** e participar das conversas do Teams **Atendimento a Auditoria** e **Contabilidade de Fundos**.

## Passo 7 — Slack

1. Em https://api.slack.com/apps → **Create New App → From scratch** (workspace da Denver).
2. **OAuth & Permissions → User Token Scopes**: `channels:history`, `groups:history`, `users:read`.
3. **Install to Workspace**, feito por alguém que participa dos 4 canais (`#id-aud-follow-up`, `#id-auditoria-next`, `#id-contabilidade-de-fundos`, `#id-upload-na-df`). O token lê o que essa pessoa enxerga.
4. Copie o **User OAuth Token** (`xoxp-…`) para `SLACK_TOKEN` e faça Redeploy.

Para incluir ou trocar canais, ajuste `SLACK_CANAIS` (servidor) e a lista `FONTES` em `public/index.html` (tela).

## Passo 8 — Monday (buscar fundos novos)

1. No Monday: foto do perfil → **Developers** → **My access tokens** → copie o token. Ele lê o que a sua conta enxerga, então use uma conta com acesso aos quadros Controle Auditoria 2026, 2025, Eventos e Horizon FIP.
2. Na Vercel, cadastre `MONDAY_TOKEN` com esse valor e faça **Redeploy**. O token fica só no servidor, e o navegador nunca o vê.
3. Na ferramenta: botão **Buscar novos** no cartão da barra lateral, ou **Configurações → Dados e sincronização → Buscar fundos novos no Monday**. Contribuidores e o dono podem usar.

Como funciona:
- **Só acrescenta.** Os fundos que já existem na ferramenta nunca são alterados, mesmo que tenham mudado no Monday. O servidor grava só se o fundo ainda não existir.
- Os itens em grupos **"Concluídos…"** do Monday são ignorados.
- Cada fundo novo entra na etapa **Caixa de entrada** do administrador, com subitens, cartas, auditor, exercício e datas, para a equipe conferir e classificar.
- O progresso aparece em tempo real no cartão da barra lateral e na tela de Configurações.
- Um fundo apagado da ferramenta volta na próxima busca se continuar em aberto no Monday.
- Os quadros e a conversão das colunas ficam em `api/monday.js`. O mapeamento é feito pelo título da coluna, não pelo código interno.

## Passo 9 — Portal ID Corretora (aba "Portal ID")

A aba **Portal ID** é uma **caixa de entrada**: mostra só o que terceiros (auditores e a equipe da ID) enviam no portal da ID (`juraudit.idcorretora.com.br`), para a equipe definir um responsável e concluir. Ela não copia o controle dos fundos: isso continua nas abas dos administradores.

O portal bloqueia acessos de servidores e não tem API liberada, então a leitura é feita **no navegador de quem está logado no portal**, por um favorito. Não precisa de variável nem de token novo.

1. Na aba Portal ID, abra **Como buscar** e arraste o botão **★ Enviar à Gestão de Auditoria** para a barra de favoritos (uma vez por computador).
2. Clique em **Abrir o portal para buscar**, entre no portal com o seu login e espere a lista de fundos aparecer.
3. Clique no favorito. Ele lê o portal (cerca de 1 minuto), abre a aba Portal ID e coloca as novidades na caixa de entrada. Contribuidores e o dono podem usar.
4. Se o navegador bloquear a janela, o favorito salva um arquivo `portal-id-AAAA-MM-DD.json`. Use **Importar arquivo .json** na aba.

O que vira tarefa (só o que foi enviado por terceiros; nada do que a Denver escreve):
- **Subitem pedido**: subitem novo pendente no checklist do portal. Sai sozinho da caixa de entrada quando o portal marca o documento como recebido ou validado.
  - Regra das conciliações: quando o item **"Conciliações mensais"** do fundo tem anexo, os subitens de **balancetes mensais** e **razão contábil** contam como feitos e vão direto para Concluídos ("Feito: Conciliações mensais com anexo no portal"). Não vale para balancete de empresas investidas. A regra fica em `ehConciliacaoMensal` e `cobertoPelaConciliacao`, em `api/portalid.js`.
  - Regra do "Não aplicável": quando um subitem pendente tem no portal um comentário que **começa** com "Não aplicável", "Não se aplica", "Não é aplicável" ou "N/A", com ou sem acento e em maiúsculas ou minúsculas (ex.: "Nao aplicavel", "Não aplicavel", "NAO SE APLICA") (de qualquer pessoa: equipe Denver, ID ou auditor), a tarefa vai para Concluídos com o motivo "Não aplicável: comentado no portal por … em …". Vale também para tarefas que já estavam abertas: são concluídas na próxima busca, mantendo responsável, urgência e comentários. Perguntas como "Não aplicável?" não contam. A regra fica em `ehNaoAplicavel`, em `api/portalid.js`.
  - Se a equipe **reabrir à mão** uma tarefa concluída automaticamente, ela continua aberta nas buscas seguintes.
  - **Itens com "Anexar"**: o portal informa em cada item se o botão "Anexar" aparece (campo `podeAnexar`), que indica os documentos que a Denver deve enviar. Cada tarefa de item guarda essa informação, e ela é atualizada a cada busca. Os cartões mostram "📎 Anexar" ou "Sob demanda".
  - Por padrão, a caixa de entrada mostra os **itens com Anexar e todos os comentários, pedidos avulsos e mensagens**. Os itens sem Anexar (sob demanda) ficam fora, com um aviso e o botão "Mostrar tudo". O filtro também tem as opções "Só itens com Anexar", "Só itens sem Anexar" e "Tudo".
  - O número no menu e na aba conta só o que está no foco; o "+N" mostra os itens sob demanda.
- **Subitem devolvido**: subitem que voltou para pendente.
- **Comentário**: observação nova num subitem.
- **Pedido avulso**: pedido de documento feito pelo auditor na conversa do fundo.
- **Mensagem**: mensagem nova na conversa do fundo.

Como funciona:
- A tela tem **Caixa de entrada** e **Concluídos**. Cada tarefa tem responsável e pode ser concluída ou reaberta, uma a uma ou em lote.
- Controle interno de cada tarefa (só a equipe Denver vê; nada volta para o portal):
  - **Urgência**: alta, média ou baixa. Também marca a borda do cartão.
  - **Prazo interno**: data, com aviso de "vence hoje" ou "X d atrasado".
  - **Comentários internos**: por exemplo, "Não é possível fazer no momento pois falta o Draft". Ficam com autor e horário. Cada pessoa pode apagar os próprios. Duas pessoas podem comentar ao mesmo tempo sem perder nada.
  - Urgência e prazo também podem ser definidos em lote, e a lista pode ser ordenada por "Prazo e urgência primeiro".
- **Minhas pendências** mostra as tarefas do Portal ID de cada responsável, ordenadas por prazo interno e urgência, com o último comentário. Dá para concluir ali mesmo, ou clicar para abrir a tarefa destacada no Portal ID. O botão **Comentar** abre, abaixo da linha, o texto da tarefa e os comentários internos para ler e escrever, sem sair de Minhas pendências. São os mesmos comentários da aba Portal ID. O número ao lado de "Minhas pendências", no menu, inclui essas tarefas.
- **Primeira busca**: entram todos os subitens pendentes e os comentários, pedidos e mensagens dos últimos 15 dias (`JANELA_INICIAL_DIAS` em `api/portalid.js`). Depois, só o que for novo.
- Buscar de novo nunca duplica tarefas nem apaga responsável ou conclusão.
- **Só leitura no portal.** Usa apenas a consulta `portalConsulta` (`meusCiclos` e `ciclo` com `visita:false`, para não marcar novidades como lidas lá). A sessão do portal nunca sai do navegador.
- Os dados ficam nas coleções `pidTarefas` (as tarefas), `pidFundos` (nome, CNPJ, mês findo, modalidade e analista de cada fundo, atualizados a cada busca) e `pidBase` (a última leitura de cada fundo, usada só para comparar), e o resumo da última busca em `config/pidSync`.
- Se a ID mudar o portal e o favorito parar de funcionar, ajuste `pidFavorito` em `public/index.html` e arraste o botão de novo para a barra de favoritos.
---

## Pendências internas (Contabilidade → DFs → Atendimento a Auditoria)

Para os pontos do auditor que dependem de outras áreas, em vez do grupo no Teams.

- **Áreas por pendência**: ao cadastrar, marque as áreas que precisam atuar (Contabilidade e/ou DFs). O Atendimento a Auditoria está sempre incluído e dá o último check. A área não envolvida aparece como "Não envolvida" e não precisa dar check; por exemplo, uma memória de cálculo só com a Contabilidade. No painel da pendência, qualquer contribuidor pode incluir ou retirar uma área enquanto ela não deu o check, e a mudança fica no log.
- **Responsável de cada área na pendência**: abaixo de cada caixa de check há um campo livre. Escreva o nome e tecle Enter ou clique em OK. O nome fica salvo e aparece como etiqueta; clique nela para trocar. Cada troca fica no log, e o nome também aparece no relatório.
- **Clique no item** (na lista ou em Minhas pendências) para abrir o painel dele, com **Arquivos** (Excel, CSV ou PDF, até 15 MB: use **Anexar arquivo** ou arraste o arquivo) e **Comentários**. Clicar de novo fecha o painel. Os arquivos anexados também aparecem como etiquetas na própria linha, e clicar no nome baixa o arquivo.
- **Histórico**: um botão pequeno no fim do painel mostra o log de atividade (cadastro, checks, áreas, responsáveis e arquivos, com dia e hora), para consultas fora da rotina. Exemplo: a Contabilidade sobe a memória de cálculo, e o Atendimento baixa para enviar ao auditor.
  - Os arquivos ficam no próprio Redis, divididos em partes de 2 MB (rota `api/arquivos.js`), e só quem está logado baixa.
  - Quem enviou ou o dono pode apagar.
  - Envio e exclusão de arquivo ficam no log.
  - O Upstash gratuito tem 256 MB no total: acompanhe o uso no painel da Vercel e apague arquivos antigos, ou suba de plano, se o volume crescer.
- **Relatório de pendências**: o botão abre um painel com o que está sem o check de cada área. Ele separa o que está "aguardando o check de vocês" e, se você quiser, o que ainda vai chegar à área. Nele:
  - escolha as áreas que entram e a responsável de cada uma, que fica salva em `config/internas` e entra no texto com @;
  - **Copiar texto para o Teams** copia o texto pronto;
  - **Gerar PDF** abre a versão para imprimir ou salvar em PDF.
  - No Teams, a menção de verdade só acontece quando você digita @ e escolhe o nome.
- **Nova pendência** (qualquer usuário do site com papel contribuidor ou dono). Campos:
  - ponto pendente;
  - fundo (texto livre);
  - **tipo de evento** (Exercício social, Liquidação, Transformação, Transferência ou Evento);
  - **data** (vem com a data de hoje);
  - urgência.
  - Também dá para criar a partir de uma tarefa do Portal ID, com o botão **Enviar às áreas**.
- **Uma lista só, "Pendências"**, sem divisão por setor. Cada linha tem o ponto, o fundo, o tipo de evento, a data, a urgência e três caixas de **Check**: Contabilidade, DFs e Atendimento.
  - Ao marcar, aparece a data e a hora do check logo abaixo da caixa.
  - Os checks seguem a ordem Contabilidade → DFs → Atendimento. A próxima caixa só libera depois da anterior.
  - Só o último check dado pode ser desmarcado.
  - Com os 3 checks, o ponto vai para **Concluídos**, e a tarefa do Portal ID de origem também é concluída.
- **Minhas pendências** mostra o que espera a área da pessoa, com o botão de check e os comentários na mesma linha. A área de cada pessoa é definida em **Equipe**.
- Os dados ficam na coleção `internas`. O log fica em `log` e os comentários em `coms`, ambos guardados por chave para que nada se perca quando duas pessoas mexem ao mesmo tempo.

## Configurações e barra lateral

- **Configurações** (rodapé da barra lateral ou menu do seu nome, no topo) tem as seções Aparência (tema claro, escuro ou automático e densidade), Minha conta (senha e sair), Equipe e acessos, Dados e sincronização, e Integrações. Tema e densidade valem para cada pessoa, no próprio navegador.
- O cartão **Fundos do Monday**, no rodapé da barra lateral, mostra quantos fundos estão em cada etapa e o percentual concluído. Ele se atualiza sozinho a cada sincronização. Durante uma importação, vira uma barra de progresso.
- O botão de sol/lua no topo alterna o tema. A tecla `/` leva direto para a busca.

## Segurança

- Senhas guardadas com scrypt; sessão em cookie `HttpOnly`/`Secure` assinado com `SESSION_SECRET`; 10 tentativas de login a cada 15 minutos por e-mail.
- Todas as rotas `api/` exigem login. Leitor não grava e não lê "Senhas e logins"; só o dono altera a equipe e importa dados.
- `KV_REST_API_TOKEN`, `SESSION_SECRET` e `SLACK_TOKEN` ficam só nas variáveis da Vercel. Nunca no código nem no Git.
- Os PDFs em `public/anexos/` são públicos para quem tiver o link. São tutoriais, sem credenciais.

## Custos e limites

- **Upstash Free**: 500 mil comandos/mês e 256 MB. Uma consulta de mudanças sem novidades gasta cerca de 2 comandos. Com a aba visível 8 h/dia, 22 dias/mês, cada pessoa gasta cerca de 42 mil comandos/mês; uma equipe de até ~8 pessoas cabe no gratuito. Acima disso, o plano pago do Upstash cobra por uso (centavos de dólar por 100 mil comandos).
- O intervalo de consulta fica em `INTERVALO` no início de `public/shim.js`.
- **Teams**: cada busca lê as 50 mensagens mais recentes de cada conversa.

## Atualizações

A versão do claude.ai continua existindo. Mudanças feitas lá não chegam aqui automaticamente, e vice-versa. Para evoluir esta versão, edite `public/index.html` (telas) e faça push: a Vercel publica sozinha.
