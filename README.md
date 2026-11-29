# Agenda G10

Agenda semanal de marketing e eventos da G10 Corretora. A aplicação oferece uma agenda compartilhada de segunda a domingo, filtros, histórico de concluídas e planejamento de conteúdos para Instagram e LinkedIn.

## Build

Execute `node build.mjs` para gerar o Worker em `dist/server/index.js`.

A versão hospedada usa um banco Cloudflare D1 vinculado como `DB`. O esquema inicial está em `drizzle/0000_agenda.sql`. A edição depende da autenticação do Sites e da variável de ambiente `AGENDA_EDITOR_EMAIL`. As rotas de edição devem ser executadas atrás de uma camada de autenticação confiável que valide e injete os cabeçalhos de identidade.

O painel de visualizações do Instagram salva os totais diários no D1. Um Cron da Vercel chama o Worker diariamente às 02:00 (horário de Brasília); ao abrir o painel, a página também confere os dados. O Worker atualiza o histórico móvel de 30 dias no máximo uma vez por dia. A série inicial cobre os últimos 30 dias disponíveis no plano atual e o histórico salvo cresce com as sincronizações. Configure `WINDSOR_API_KEY` como segredo do Worker; nunca coloque essa chave no código do site ou em variáveis públicas da Vercel. A conta consultada é a conta G10 já conectada ao Windsor.ai.

Este repositório contém o código. Os agendamentos são mantidos no banco da aplicação hospedada. O agendamento de conteúdo registra o planejamento editorial.

## Vercel

Importe o repositório na Vercel para publicar a interface pública. O comando
`node build-vercel.mjs` gera a saída em `public/`. A rota de leitura consulta
o banco em produção pelo Sites, e o link de edição abre a aplicação autenticada.
