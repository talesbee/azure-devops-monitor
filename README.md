# Monitoramento Azure DevOps

Pequeno painel local para consultar os agentes dos pools **Homologação (19)** e **Produção (18)** do Azure DevOps.

## Requisitos

- Node.js 20 ou superior
- PAT do Azure DevOps com permissões de leitura de Agent Pools e Builds

## Instalação

1. Extraia a pasta do projeto.
2. Abra um terminal dentro dela.
3. Instale as dependências:

   ```bash
   npm install
   ```

4. Crie o arquivo `.env` copiando `.env.example`:

   ```bash
   cp .env.example .env
   ```

5. Edite `.env` e informe seu PAT:

   ```env
   AZURE_DEVOPS_ORG=GTISESCMT
   AZURE_DEVOPS_PAT=SEU_PAT
   MONITOR_WEBHOOK_TOKEN=DEFINA_UM_TOKEN_SECRETO_FORTE
   PORT=3000
   ```

6. Inicie o servidor:

   ```bash
   npm start
   ```

7. Abra no navegador:

   http://localhost:3000

## Implantação no IIS com iisnode

1. Instale o Node.js 20 ou superior no servidor IIS e habilite o módulo
   [iisnode](https://github.com/Azure/iisnode).
2. Copie o projeto para a pasta do site e execute `npm install` nessa pasta
   para instalar as dependências.
3. Crie o `.env` a partir do `.env.example` e informe o PAT com a menor
   permissão necessária.
4. No IIS, aponte o site para a raiz do projeto. O arquivo `web.config`
   configura o iisnode e redireciona as requisições para `server.js`.
5. Configure o Application Pool com **No Managed Code** (Sem código
   gerenciado) e inicie o site.
6. Acesse o endereço configurado no IIS e valide `/health`.

O `web.config` habilita os logs do iisnode, monitora alterações em
`web.config` e arquivos JavaScript e bloqueia o acesso aos segmentos
`node_modules`, `.env` e `iisnode`.

## Funcionamento

- O HTML consulta o endpoint relativo `./api/monitoramento/azure-devops/agents`, permitindo uso na raiz ou em um subdiretório IIS.
- O Node.js consulta os dois pools no Azure DevOps usando autenticação Basic com o PAT.
- O PAT permanece no `.env` e não é enviado ao navegador.
- O painel atualiza a cada 5 segundos enquanto algum agente possui uma execução ativa.
- Sem execução ativa, atualiza a cada 60 segundos.
- Em caso de erro, tenta novamente após 60 segundos.

## Atualização antecipada pelos agentes de deploy

Configure um token secreto no `.env` da instalação:

```env
MONITOR_WEBHOOK_TOKEN=DEFINA_UM_TOKEN_SECRETO_FORTE
```

Não use o exemplo do arquivo ou compartilhe o token. O valor deve ser enviado
ao servidor pelos agentes no header `X-Monitor-Token`:

```bash
curl --fail-with-body --request POST \
  --header "X-Monitor-Token: DEFINA_UM_TOKEN_SECRETO_FORTE" \
  http://IP_DO_SERVIDOR:3000/api/monitoramento/azure-devops/refresh
```

Exemplo de resposta bem-sucedida:

```json
{
  "refresh_requested": true,
  "refresh_in_progress": false,
  "message": "Atualização solicitada."
}
```

Requisições sem token ou com token inválido retornam `401`. As notificações
usam o mesmo fluxo de consulta dos pools Homologação (19) e Produção (18)
que alimenta o painel. Consultas já iniciadas são agrupadas: novas
notificações não disparam requisições adicionais ao Azure DevOps.

Ao iniciar o Node.js diretamente, o servidor escuta em `0.0.0.0`, permitindo
acesso pela rede local. Libere apenas a porta necessária no firewall e acesse
por `http://IP_DA_MAQUINA:3000`. Não exponha o serviço diretamente à Internet.

## Observações

- O projeto identifica o agente pelo nome esperado (`SRV-HOMOLOGACOE` e `SRV-IIS01`). Se não encontrar esse nome no pool, utiliza o primeiro agente retornado.
- O campo `assignedRequest` é tratado como execução ativa. Na ausência dele, o painel apresenta `lastCompletedRequest`.
- Para disponibilizar o painel em outra máquina, não basta abrir `localhost`: será necessário hospedar o Node.js em um servidor acessível e proteger o endpoint com autenticação. Não exponha esse serviço publicamente sem proteção.
- Nunca versione ou compartilhe o arquivo `.env`.
- Nunca coloque o PAT no código, no `index.html`, em logs ou no controle de versão. Restrinja as permissões do PAT ao mínimo necessário e proteja o arquivo `.env` no servidor.
- O PAT que estava exposto neste projeto deve ser imediatamente revogado no Azure DevOps e substituído por um novo PAT; rotacione-o periodicamente e repita o procedimento se ele tiver sido compartilhado ou registrado em algum lugar.
