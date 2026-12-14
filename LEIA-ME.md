# Casa de Maria — site e sistema de reservas

Site próprio para aluguel por temporada, com calendário de disponibilidade, simulação de valores,
solicitação de reserva com aprovação e painel administrativo.

## 1. Estrutura e organização do site

**Site público (uma página, com navegação por âncoras):**

1. **Início** — foto de capa, nome, frase de destaque, cidade/estado (quando informados) e busca
   rápida com entrada, saída e hóspedes + botão “Consultar disponibilidade”.
2. **A casa** — texto de abertura, descrição e diferenciais.
3. **Galeria** — fotos separadas por ambiente, com ampliação, setas, teclado e gesto de deslizar.
4. **Detalhes** — capacidade, quartos, camas, banheiros, vagas, comodidades, horários, regras e
   políticas de animais e festas.
5. **Localização** — cidade, região, distâncias e mapa da região aproximada (sem marcador exato).
6. **Disponibilidade e valores** — calendário interativo + simulação + botão “Solicitar reserva”.
7. **Perguntas frequentes**.
8. Rodapé com contato, política de privacidade (LGPD) e link para a área do anfitrião.
9. **Botão flutuante de WhatsApp** em todas as telas.

**Painel administrativo (`/admin`)**: Visão geral · Reservas · Calendário · Preços · Casa e textos · Fotos · Conta.

## 2. Identidade visual

Construída a partir das próprias fotos:

| Cor | Uso | Origem |
|---|---|---|
| Verde-floresta `#1f3a2d` | textos de destaque, botões, painel de simulação | portas e janelas pintadas de verde |
| Tijolo `#a4452f` | botão principal, detalhes | fachada em tijolinho vermelho |
| Areia `#f3ede2` | fundo | paredes internas cor de areia |
| Papel `#faf7f1` | seções alternadas | — |

Tipografia: **Fraunces** (serifada, para títulos — elegante e acolhedora) e **DM Sans** (textos e interface).
Layout editorial, com muito respiro, fotos grandes e animações discretas.

## 3. Arquitetura

```
src/app.js                  rotas da API (a mesma no Netlify e no computador)
src/storage.js              onde os dados ficam: Netlify Blobs (no ar) ou data/state.json (local)
src/state.js                formato dos dados e dados iniciais
src/seed.json               textos e dados da casa usados na primeira publicação
src/booking.js              disponibilidade, conflitos e cálculo de preços
src/auth.js                 senhas (scrypt) e sessões
src/validate.js             validação de formulários
netlify/functions/api.mjs   API no Netlify (Netlify Functions)
netlify.toml                configuração do Netlify (pasta publicada, cabeçalhos de segurança)
server.js                   servidor para rodar no próprio computador
public/                     site público (HTML, CSS, JS) e fotos
public/admin/               painel administrativo
```

## 4. Tecnologias e banco de dados

- **Hospedagem:** Netlify. As páginas e fotos são arquivos estáticos (pasta `public/`); a API roda em
  **Netlify Functions**; os dados ficam no **Netlify Blobs** do próprio site — sem outro serviço ou conta.
- **Backend:** Node.js com módulos nativos (`node:crypto` etc.) e uma única dependência, `@netlify/blobs`
  (a biblioteca oficial do Netlify para o armazenamento).
- **Dados:** um documento JSON com as "tabelas" `bookings` (reservas), `customers` (hóspedes), `payments`
  (pagamentos), `history` (histórico), `blocks` (bloqueios), `priceRules` (temporadas/feriados/datas
  especiais), `photos`, `settings` (textos e preços), `admins` e `sessions`. Fotos enviadas pelo painel
  ficam numa segunda área do Blobs e são servidas em `/uploads/...`.
- **Frontend:** HTML, CSS e JavaScript puros — carregamento rápido, sem framework.

**Como os conflitos são evitados:** um período ocupa as noites de [entrada, saída). Reservas confirmadas,
bloqueios manuais e solicitações com retenção ativa ocupam datas. Toda gravação lê os dados com
consistência forte, verifica conflitos e grava **somente se ninguém gravou no meio do caminho**
(gravação condicional por versão/ETag); se alguém gravou, a operação é refeita sobre os dados novos.
Duas pessoas nunca conseguem o mesmo período, mesmo enviando ao mesmo tempo (testado com 12 pedidos
simultâneos). A confirmação pelo anfitrião verifica de novo.

**Preços:** cada noite usa, nesta ordem, data especial › feriado › temporada › diária de fim de semana ›
diária de semana. Depois entram hóspede extra, taxa de limpeza e o maior desconto por tempo de estadia.

**Segurança e LGPD:** senhas com scrypt; cookie de sessão `HttpOnly` + `SameSite=Strict`; limite de
tentativas de login; verificação de origem nas alterações; cabeçalhos de segurança (CSP etc.); campo
anti-robô e limite de envios no formulário; consentimento explícito; política de privacidade; o
calendário público mostra só datas (nenhum dado pessoal); botão no painel para apagar os dados pessoais
de um hóspede a pedido.

**Pagamento online (futuro):** a tabela `payments` já tem `provider` e `external_id` para receber
pagamentos de um serviço como Mercado Pago, Stripe ou PagSeguro. Hoje os pagamentos são registrados
manualmente pelo anfitrião. **Nenhuma integração de pagamento foi implementada.**

## 5. Informações que ainda faltam (preencher no painel → “Casa e textos” e “Preços”)

O painel mostra uma lista de verificação. Nada disso foi inventado — enquanto estiver vazio, não aparece no site:

- Cidade, estado e região; ponto aproximado para o mapa; locais próximos com distâncias
- Número de WhatsApp e e-mail de contato
- Capacidade máxima, quartos, camas, banheiros e vagas
- Cozinha, ar-condicionado, piscina, churrasqueira, Wi-Fi, roupas de cama e banho, eletrodomésticos
- Horários de check-in e check-out, regras da casa, política de animais e de festas
- Valores das diárias, taxas, descontos, temporadas e feriados
- Fotos de banheiros e de áreas de lazer, se houver

Os textos de apresentação e as legendas foram escritos **apenas com o que aparece nas fotos** e podem ser editados.

## Publicar no Netlify

1. No Netlify: **Add new site → Import an existing project → GitHub** e escolha este repositório.
   As configurações vêm do `netlify.toml` (pasta publicada `public`, funções em `netlify/functions`).
2. Em **Site configuration → Environment variables**, crie `ADMIN_PASSWORD` com uma senha inicial
   (e, se quiser, `ADMIN_USER`; o padrão é `admin`). Faça um novo deploy depois de criar a variável.
3. Abra `https://SEU-SITE.netlify.app/admin`, entre com essa senha e crie a senha definitiva
   (o painel exige a troca no primeiro acesso).

Cada `git push` na branch principal publica uma nova versão automaticamente. Os dados (reservas, preços,
textos alterados no painel) ficam no Netlify Blobs e **não** são apagados por um novo deploy.

## Rodar no próprio computador

```powershell
npm install
npm start
```

Abra `http://localhost:3000` (site) e `http://localhost:3000/admin` (painel). Os dados locais ficam em
`data/` (fora do git). Na primeira execução é criado o usuário `admin` com uma senha aleatória, gravada em
`data/ACESSO-INICIAL-ADMIN.txt`; o painel pede para trocá-la no primeiro acesso — depois apague o arquivo.

Variáveis opcionais: `PORT`, `ADMIN_USER`, `ADMIN_PASSWORD` (senha inicial), `DATA_DIR`.
O cookie de sessão recebe `Secure` automaticamente quando o site é acessado por HTTPS.

## Serviços externos

- **Google Fonts** (tipografia) e **OpenStreetMap** (mapa) — gratuitos, sem cadastro.
- **Notificação de nova solicitação:** após enviar, o visitante vê um botão que abre o WhatsApp do
  anfitrião com o resumo do pedido, e o painel destaca as solicitações pendentes.
  **Aviso automático por e-mail ou WhatsApp não está implementado**: exigiria um serviço de envio de
  e-mail (SMTP, ex.: Brevo, SendGrid, Amazon SES) ou a API oficial do WhatsApp Business (Meta), com
  conta e credenciais próprias.
- **Hospedagem:** Netlify (HTTPS incluído). Um domínio próprio pode ser ligado em
  **Domain management** no Netlify. Fotos enviadas pelo painel são reduzidas no navegador antes do envio,
  porque as Netlify Functions aceitam requisições de até cerca de 6 MB.
