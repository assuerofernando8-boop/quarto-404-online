# Quarto 404 — Online

Jogo multiplayer em tempo real, com página HTML e servidor Node.js no mesmo serviço.

## Publicar gratuitamente no Render

**Pré-requisitos:** uma conta GitHub e uma conta Render. A disponibilidade do plano gratuito depende das condições actuais do Render. Se o serviço pedir verificação de idade ou identidade, peça ajuda a um responsável; não partilhe palavras-passe aqui.

1. Extraia o ZIP no computador.
2. Crie um repositório no GitHub com o nome `quarto404-online`.
3. Envie para esse repositório todos os ficheiros desta pasta, incluindo `render.yaml`, `server.js`, `package.json` e a pasta `public`.
4. Entre no Render e escolha **New → Blueprint**.
5. Ligue a conta GitHub, escolha o repositório `quarto404-online` e confirme a criação do serviço descrito em `render.yaml`.
6. Aguarde o estado **Live**. O Render apresentará um endereço HTTPS terminado em `onrender.com`.
7. Abra esse endereço no telemóvel e partilhe-o com os jogadores. Cada participante usa o mesmo endereço e entra com o código da sala.

O ficheiro `render.yaml` configura o serviço Node, os comandos de instalação/arranque e a verificação `/health`. Não contém segredos nem credenciais.

## Teste local

Requer Node.js 18 ou superior:

```bash
npm install
npm start
```

Abra `http://localhost:3000`.

## Funcionalidades

- Salas privadas com código aleatório de seis caracteres.
- Até oito jogadores por sala.
- Selecção de personagens, prontidão e início pelo anfitrião.
- Chat, exploração, pontuação, afinidade e classificação.
- Interface adaptada a telemóveis.

## Segurança e limitações

- Helmet, política CSP, cabeçalhos de segurança e limite de pedidos HTTP.
- Limites de eventos por ligação e tamanho máximo de mensagens Socket.IO.
- Validação de códigos, personagens, nomes e mensagens.
- Conteúdo de jogadores apresentado como texto, não como HTML.
- Não recolhe email, telefone, localização ou palavra-passe.
- Não existe autenticação de contas; o código da sala é o convite. Não partilhe códigos privados publicamente.
- Salas e partidas ficam em memória e são perdidas se o serviço reiniciar ou adormecer.
- O plano gratuito pode suspender serviços inactivos e pode ter limites de utilização.
- Este é um protótipo com medidas básicas de segurança, não uma plataforma auditada nem uma garantia de segurança total. Não introduza dados pessoais ou sensíveis.
- Antes de uma utilização pública alargada, é necessária revisão de segurança, testes de carga e, se necessário, armazenamento persistente.

## Ajuda

Se o Render mostrar erro de publicação, copie apenas a mensagem técnica não sensível e envie-a para análise. Nunca envie palavras-passe, tokens ou códigos privados.
