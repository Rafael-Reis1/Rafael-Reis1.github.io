<div align="center">

# Rafael Reis — Portfólio & Aplicações Web

**Portfólio pessoal e suíte de aplicações PWA, ferramentas para desenvolvedores e utilitários client-side com foco em performance, privacidade e engenharia de software.**

[![Site Online](https://img.shields.io/badge/Portf%C3%B3lio-Online-0A66C2?style=for-the-badge&logo=githubpages&logoColor=white)](https://rafael-reis1.github.io/)
[![LinkedIn](https://img.shields.io/badge/LinkedIn-Rafael%20Reis-0077B5?style=for-the-badge&logo=linkedin&logoColor=white)](https://www.linkedin.com/in/rafael-reis-00331b85/)
[![Email](https://img.shields.io/badge/Email-Contato-EA4335?style=for-the-badge&logo=gmail&logoColor=white)](mailto:rafael.reis1776@gmail.com)

[Sobre Mim](#sobre-mim) • [Projetos em Destaque](#projetos-em-destaque) • [Outros Projetos & Utilitários](#outros-projetos-e-utilitários) • [Testes & Scripts](#qualidade-testes-e-scripts) • [Stack](#stack-tecnológica)

</div>

---

## Sobre Mim

Sou **Engenheiro de Software** com foco em **arquitetura de microsserviços, mensageria assíncrona e integrações corporativas**. Trabalho diariamente com **Node.js, NestJS, TypeScript, Redis/BullMQ e SQL Server**, integrando ecossistemas corporativos e ERPs (**TOTVS RM e Fluig**), além de desenvolver **PWAs**, **apps nativos (Android/Wear OS)** e **ferramentas desktop em Rust**.

- **Foco principal:** Backend escalável, APIs REST, filas assíncronas com idempotência/retry, modelagem relacional e automação de processos corporativos.
- **Projetos autorais:** Aplicações offline-first (PWAs), processamento local no navegador (*privacy-first*), WebRTC, IA local e desenvolvimento nativo mobile/desktop.

---

## Projetos em Destaque

### 1. Koban — Gestão Financeira Pessoal (PWA)
> **Demo:** [rafael-reis1.github.io/finance/finance.html](https://rafael-reis1.github.io/finance/finance.html) · **Código:** [`finance/`](./finance/)

Aplicação Web Progressiva de controle financeiro pessoal com visual **Material 3 Expressive**, sincronizada em tempo real via Firebase e com **paridade 1:1** com o app nativo **Koban Android & Wear OS**.

- **Carteira & Faturas:** gestão de contas, carteiras digitais, benefícios, cartões de crédito com fechamento/vencimento, parcelamentos, investimentos e metas de economia.
- **Análise & Planejamento:** Nota Financeira (0–100), projeção de fluxo de caixa, orçamentos por categoria, gestão de contas a vencer/atrasadas e mapa de gastos.
- **Colaboração & Automação:** Grupos Compartilhados em tempo real, recorrências/assinaturas, modo de privacidade, alertas por e-mail via Cloud Functions e exportação de extrato em CSV.
- **Stack:** JavaScript (ES Modules), Material 3 CSS, Firebase (Auth, Firestore & Cloud Functions), Chart.js, PWA.

---

### 2. Minha Biblioteca — Reading Manager (PWA)
> **Demo:** [rafael-reis1.github.io/reading/reading.html](https://rafael-reis1.github.io/reading/reading.html) · **Código:** [`reading/`](./reading/)

Gerenciador de biblioteca pessoal focado em métricas reais de esforço de leitura, organização de acervo e funcionamento offline.

- **Paginômetro Real:** contabiliza páginas efetivamente lidas considerando releituras e abandonos.
- **Estatísticas & Heatmap:** metas anuais, gráficos separados por período e mapa de calor de atividades de leitura.
- **Catálogo Inteligente:** busca integrada de capas e metadados via **OpenLibrary** e **Google Books API**, além de tags flexíveis (ex.: *Físico* + *Audiobook* simultaneamente).
- **Stack:** JavaScript (Vanilla), Firebase (Auth & Firestore), OpenLibrary API, Google Books API, Canvas API, PWA.

---

### 3. Leitor de Logs TOTVS/Fluig — Web & Desktop (Rust + GPUI)
> **Demo Web:** [rafael-reis1.github.io/Leitor-logs-totvs-fluig/leitor.html](https://rafael-reis1.github.io/Leitor-logs-totvs-fluig/leitor.html) · **Código:** [`Leitor-logs-totvs-fluig/`](./Leitor-logs-totvs-fluig/) · **App Desktop:** [`rust-gpui/`](./Leitor-logs-totvs-fluig/rust-gpui/)

Ferramenta especializada na análise de arquivos de log extensos do ecossistema **TOTVS Fluig**, disponível em versão **Web PWA** e em **aplicativo desktop nativo acelerado por GPU** em **Rust + GPUI**.

- **Processamento de alto volume:** leitura client-side de arquivos grandes, suporte a múltiplos arquivos, descompressão `.gz` e agrupamento de linhas repetidas.
- **Investigação rápida:** filtros por severidade (`INFO`, `WARN`, `ERROR`), janela de data/hora, busca com Regex, highlight inline e visualização hierárquica de *Stack Traces*.
- **Versão Desktop Nativa (`fluig-log-gpui`):** Cargo workspace (`fluig-log-core` + `fluig-log-gpui`) com lista virtualizada, drag-and-drop nativo, atalhos de teclado e exportação para `.log`, `.csv` e `.json`.
- **Stack:** JavaScript, FileReader API, Regex · **Desktop:** Rust, GPUI.

---

### 4. WebDrop P2P
> **Demo:** [rafael-reis1.github.io/P2PShare/P2PShare.html](https://rafael-reis1.github.io/P2PShare/P2PShare.html) · **Código:** [`P2PShare/`](./P2PShare/)

Plataforma ponto-a-ponto para transferência direta de arquivos e streaming de vídeo/tela em tempo real via **WebRTC**, sem trânsito de mídia em servidor intermediário.

- **Streaming & Produção:** suporte a **OBS Studio (Clean Feed)** para uso de câmera/tela em transmissões.
- **Experiência PWA:** instalável em mobile/desktop, suporte a **Web Share Target** e reconexão inteligente em arquitetura serverless.
- **Stack:** WebRTC, JavaScript, PWA.

---

### 5. Estúdio de Imagem com IA & Suítes PDF (100% Client-Side)
Coleção de ferramentas multimídia que rodam integralmente no navegador do usuário, sem upload de arquivos sensíveis para servidores externos:

- **Estúdio de Imagem com IA** ([`imgConver/`](./imgConver/) · [Demo](https://rafael-reis1.github.io/imgConver/imgConver.html)): remoção de fundo com IA local, OCR, conversão de formatos, compressão, filtros e censura automática.
- **Suíte de Ferramentas PDF** ([`pdfTools/`](./pdfTools/) · [Demo](https://rafael-reis1.github.io/pdfTools/pdfTools.html)): unir, dividir, reorganizar páginas, assinar, aplicar marca d'água, extrair texto/OCR e converter PDFs em imagens (`PDF-Lib` + `PDF.js`).
- **Criador de Livretos PDF** ([`pdfFormatter/`](./pdfFormatter/) · [Demo](https://rafael-reis1.github.io/pdfFormatter/pdfFormater.html)): imposição automática de páginas (*booklet*) pronta para impressão e encadernação com preview em tempo real.

---

### 6. Suíte Dev & Utilitários
> **Demo:** [rafael-reis1.github.io/devTools/devTools.html](https://rafael-reis1.github.io/devTools/devTools.html) · **Código:** [`devTools/`](./devTools/)

Central unificada de utilitários de TI 100% no navegador: Diff de texto, conversor Excel/TSV para SQL/JSON/Markdown, inspetor JSON/XML/JWT/Base64, Kit LGPD & CPF/CNPJ e integração com as ferramentas auxiliares do repositório.

---

## Outros Projetos e Utilitários

| Projeto | Descrição | Stack | Código | Demo |
| :--- | :--- | :--- | :---: | :---: |
| **Gemini Nano Web App** | Chat local com a API nativa de IA do Chrome (`window.ai`), personas customizáveis, Mermaid, LaTeX e preview de código. | Chrome AI · Marked · Mermaid | [`chromeAILocal/`](./chromeAILocal/) | [Abrir](https://rafael-reis1.github.io/chromeAILocal/chromeAILocal.html) |
| **Agenda Inteligente** | Calendário no estilo Google Agenda com eventos multi-dia em barras contínuas, visão semanal/mensal e Glassmorphism. | JavaScript · CSS | [`weekAgenda/`](./weekAgenda/) | [Abrir](https://rafael-reis1.github.io/weekAgenda/weekAgenda.html) |
| **Ambilight Web Player** | Recria o efeito *Ambilight* reativo em vídeos usando filtros SVG e CSS dinâmico. | SVG · CSS · JS | [`Ambient-Light-Effect/`](./Ambient-Light-Effect/) | [Abrir](https://rafael-reis1.github.io/Ambient-Light-Effect/Ambient-Light-Effect.html) |
| **Comparador de Listas** | Identifica itens ausentes, adicionais e duplicados entre duas listas de texto. | JavaScript | [`ComparaListasNomes/`](./ComparaListasNomes/) | [Abrir](https://rafael-reis1.github.io/ComparaListasNomes/ComparaListasNomes.html) |
| **Formatador de Listas** | Converte colunas (Excel/SQL) em listas separadas por vírgula prontas para cláusulas SQL `IN (...)`. | JavaScript | [`Formatar para lista.../`](./Formatar%20para%20lista%20separada%20por%20virgulas/) | [Abrir](https://rafael-reis1.github.io/Formatar%20para%20lista%20separada%20por%20virgulas/Formatar%20para%20lista%20separada%20por%20virgulas.html) |
| **Soma de Valores** | Extrai e soma automaticamente valores monetários de textos livres ou desformatados. | JavaScript · Regex | [`somaValores/`](./somaValores/) | [Abrir](https://rafael-reis1.github.io/somaValores/somaValores.html) |
| **Gerador de Links MD** | Utilitário rápido para gerar e organizar links formatados em Markdown. | JavaScript | [`linksMD/`](./linksMD/) | [Abrir](https://rafael-reis1.github.io/linksMD/linksMD.html) |

---

## Qualidade, Testes e Scripts

O repositório mantém validação de sintaxe e **11 suítes automatizadas** cobrindo regras de negócio (Koban, Reading Manager, PDF Tools/Formatter, ImgConver, Leitor de Logs, Chrome AI, WebDrop P2P, DevTools, utilitários e smoke test de DOM do portfólio com `jsdom`).

```bash
# Instalar dependências de desenvolvimento (jsdom)
npm install

# Rodar validação completa + todas as suítes de testes
npm test

# Exemplos de suítes individuais
npm run test:finance      # Regras de negócio do Koban
npm run test:reading      # Paginômetro e acervo do Reading Manager
npm run test:portfolio    # Smoke test de DOM (abas, busca, modal, currículo)
npm run test:logs         # Parser e filtros do Leitor de Logs TOTVS/Fluig
npm run test:devtools     # Utilitários da Suíte Dev
npm run test:p2pshare     # WebDrop P2P
npm run test:pdftools     # Suíte de Ferramentas PDF
npm run test:imgconver    # Estúdio de Imagem

# Utilitários de build e manutenção
npm run validate          # Valida sintaxe JS do repositório
npm run cache             # Atualiza versões de cache-busting (Service Workers e assets)
npm run build:desktop     # Compila o binário nativo Rust/GPUI do Leitor de Logs para o SO atual
```

As regras de segurança do Firestore utilizadas pelas aplicações conectadas ao Firebase estão versionadas em [`firestore.rules`](./firestore.rules).

---

## Stack Tecnológica

**Backend & Arquitetura**

![TypeScript](https://img.shields.io/badge/TypeScript-007ACC?style=for-the-badge&logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![NestJS](https://img.shields.io/badge/NestJS-E0234E?style=for-the-badge&logo=nestjs&logoColor=white)
![Redis](https://img.shields.io/badge/Redis%20%2F%20BullMQ-DC382D?style=for-the-badge&logo=redis&logoColor=white)
![SQL Server](https://img.shields.io/badge/SQL%20Server-CC2927?style=for-the-badge&logo=microsoftsqlserver&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-2496ED?style=for-the-badge&logo=docker&logoColor=white)

**Web, Mobile & Desktop**

![JavaScript](https://img.shields.io/badge/JavaScript-323330?style=for-the-badge&logo=javascript&logoColor=F7DF1E)
![HTML5](https://img.shields.io/badge/HTML5-E34F26?style=for-the-badge&logo=html5&logoColor=white)
![CSS3](https://img.shields.io/badge/CSS3-1572B6?style=for-the-badge&logo=css3&logoColor=white)
![PWA](https://img.shields.io/badge/PWA-5A0FC8?style=for-the-badge&logo=pwa&logoColor=white)
![Firebase](https://img.shields.io/badge/Firebase-FFCA28?style=for-the-badge&logo=firebase&logoColor=black)
![WebRTC](https://img.shields.io/badge/WebRTC-333333?style=for-the-badge&logo=webrtc&logoColor=white)
![Kotlin](https://img.shields.io/badge/Kotlin%20%2F%20Android-7F52FF?style=for-the-badge&logo=kotlin&logoColor=white)
![Rust](https://img.shields.io/badge/Rust%20%2F%20GPUI-000000?style=for-the-badge&logo=rust&logoColor=white)

---

## Contato

- **Portfólio:** [rafael-reis1.github.io](https://rafael-reis1.github.io/)
- **GitHub:** [@Rafael-Reis1](https://github.com/Rafael-Reis1)
- **LinkedIn:** [Rafael Reis](https://www.linkedin.com/in/rafael-reis-00331b85/)
- **E-mail:** [rafael.reis1776@gmail.com](mailto:rafael.reis1776@gmail.com)
