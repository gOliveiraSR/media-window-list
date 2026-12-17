<p align="center">
  <img src="files/media-window-list@gOliveiraSR/icon.png" alt="Ícone do Multimedia Window List" width="96" />
</p>

<h1 align="center">Multimedia Window List</h1>

<p align="center">
  Um applet leve para o painel do Cinnamon que combina lista de janelas reordenável, pré-visualizações em miniatura ao vivo, escurecimento de janelas ao passar o mouse e controles de mídia MPRIS2 integrados.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Cinnamon-6.6.7-86be43" alt="Cinnamon 6.6.7" />
  <img src="https://img.shields.io/badge/Runtime-GJS%20%2F%20CJS-444444" alt="GJS / CJS" />
  <img src="https://img.shields.io/badge/M%C3%ADdia-MPRIS2%20%2F%20D--Bus-2f6feb" alt="MPRIS2 / D-Bus" />
  <img src="https://img.shields.io/badge/Depend%C3%AAncias-Nenhuma-2da44e" alt="Sem dependências externas" />
</p>

---

## Visão Geral

O **Multimedia Window List** (`media-window-list@gOliveiraSR`) substitui o fluxo padrão da lista de janelas do Cinnamon por um lançador compacto baseado em ícones, com miniaturas em tempo real via `Clutter.Clone` e controles de reprodução por janela — tudo sem bibliotecas de terceiros nem dependências externas.

## Recursos

- **Aplicativos fixados e em execução:** Integra-se à chave `favorite-apps` do Cinnamon e exibe um indicador numérico (badge) sempre que um aplicativo possui mais de uma janela aberta.
- **Reordenação por arrastar e soltar (Drag & Drop):** Permite reorganizar os ícones diretamente no painel; a ordem definida é salva em `custom-order` e sincronizada com `favorite-apps`.
- **Pré-visualização de janelas ao vivo:** Passar o cursor sobre um aplicativo aberto exibe miniaturas escalonadas (`200 × 150`) com título truncado e botão de fechamento rápido em cada prévia. Janelas minimizadas são restauradas temporariamente durante o hover e minimizadas novamente ao afastar o ponteiro.
- **Escurecimento ao focar prévia (Dimming):** Reduz opcionalmente a opacidade das janelas secundárias (`NORMAL`, `DIALOG` e `MODAL_DIALOG`) enquanto destaca a janela correspondente à miniatura sob o cursor.
- **Controles de mídia MPRIS2 assíncronos:** Consulta o barramento D-Bus da sessão sem bloquear o shell do Cinnamon (timeout de `500 ms` por chamada) e adiciona botões de Anterior, Reproduzir/Pausar e Próxima logo abaixo das miniaturas compatíveis.
- **Folha de estilos separada:** Todas as regras visuais ficam isoladas em `stylesheet.css` com prefixos próprios, evitando conflitos com os temas padrão da lista de janelas do Cinnamon.
- **Código nativo sem dependências:** Construído exclusivamente sobre as APIs nativas do Cinnamon/GNOME (`St`, `Clutter`, `Meta`, `Gio`, `GLib`, `PopupMenu`, `DND`, `Settings` e `SignalManager`).

## Referência de Interações

| Ação | Comportamento |
| :--- | :--- |
| **Clique esquerdo (0 janelas)** | Abre o aplicativo fixado. |
| **Clique esquerdo (1 janela)** | Foca a janela ou a minimiza caso já esteja em foco. |
| **Clique esquerdo (2+ janelas)** | Alterna a exibição do menu de pré-visualizações. |
| **Clique do meio** | Abre uma nova instância/janela do aplicativo. |
| **Clique direito** | Abre o menu de contexto (nova janela, opções do applet, mover para outra área de trabalho, fixar/desafixar, minimizar, maximizar/restaurar, fechar/abrir). |
| **Passar o mouse (Hover)** | Exibe as miniaturas das janelas após o tempo definido em `hover-delay`. |
| **Arrastar e soltar** | Reordena os ícones no painel. |

## Instalação

### Requisitos

- Ambiente gráfico **Cinnamon** (testado na versão 6.6.7)
- **Linux** com sistema de arquivos `/proc` (usado na verificação de PID pai para o MPRIS2)
- **D-Bus de sessão** com reprodutores de mídia ou navegadores compatíveis com MPRIS2

### Instalação Manual

1. Clone este repositório:
   ```bash
   git clone [https://github.com/gOliveiraSR/media-window-preview.git](https://github.com/gOliveiraSR/media-window-preview.git)
   ```
2. Copie a pasta do applet para o diretório local de applets do Cinnamon, garantindo que o nome da pasta corresponda ao UUID:
   ```bash
   mkdir -p ~/.local/share/cinnamon/applets
   cp -r media-window-preview ~/.local/share/cinnamon/applets/media-window-list@gOliveiraSR
   ```
   *(Se a raiz do repositório já contiver uma subpasta `media-window-list@gOliveiraSR/`, copie apenas essa subpasta.)*
3. Recarregue o Cinnamon:
   - Pressione `Alt + F2`, digite `r` e tecle `Enter` (ou encerre a sessão e entre novamente).
4. Acesse **Configurações do Sistema → Applets**, selecione **Multimedia Window List** e adicione-o ao painel.

## Configuração

A janela de configurações pode ser aberta em **Clique direito → Applet Options → Configure** ou diretamente em **Configurações do Sistema → Applets**.

| Chave | Tipo | Padrão | Intervalo / Passo | Descrição |
| :--- | :--- | :--- | :--- | :--- |
| `hover-delay` | Spinbutton | `200 ms` | `50–1000` (passo `50`) | Tempo de espera antes de abrir o preview ao passar o mouse. |
| `close-delay` | Spinbutton | `150 ms` | `50–1000` (passo `50`) | Tempo antes de fechar o preview após o ponteiro sair do ícone ou do menu. |
| `enable-dimming` | Checkbox | `true` | — | Ativa o ajuste de opacidade das janelas ao focar uma miniatura. |
| `dim-opacity` | Spinbutton | `60` | `0–255` (passo `5`) | Opacidade das janelas de fundo. Limitada automaticamente para nunca ultrapassar `active-window-opacity`. |
| `active-window-opacity` | Spinbutton | `200` | `100–255` (passo `5`) | Opacidade da janela correspondente à miniatura sob o ponteiro. |
| `show-media-controls` | Checkbox | `true` | — | Exibe os botões de Anterior / Play-Pause / Próxima quando há mídia ativa via MPRIS2. |
| `custom-order` | Generic *(interna)* | `[]` | — | Persiste a ordem dos ícones no painel definida por drag & drop. |

## Como Funciona a Detecção MPRIS2

Com `show-media-controls` ativado, ao abrir o menu de pré-visualizações o applet lista de forma assíncrona os barramentos `org.mpris.MediaPlayer2.*` e associa cada reprodutor às janelas abertas usando três critérios em ordem:

1. **Árvore de processos:** Lê `/proc/<pid>/stat` (subindo até 5 níveis de PID pai) para relacionar o PID da janela ao PID Unix da conexão D-Bus.
2. **Família de navegadores:** Correlaciona as classes de janelas baseadas em Chromium (`chrome`, `chromium`, `brave`, `vivaldi`, `edge`, `opera`) e Firefox (`firefox`, `floorp`, `librewolf`, `zen`, `waterfox`) aos nomes de barramento MPRIS2, com fallback para trechos normalizados do `WM_CLASS`.
3. **DesktopEntry (fallback):** Compara a propriedade `DesktopEntry` do MPRIS2 com o identificador `.desktop` do aplicativo.

Para navegadores, o título obtido nos metadados (`xesam:title`) também é confrontado com o título da janela (correspondência completa ou dos primeiros 20 caracteres, desde que tenha ao menos 8 caracteres), evitando que os botões apareçam em abas/janelas que não estão tocando a mídia. Apenas reprodutores fora do estado `Stopped` e com metadados preenchidos exibem os controles.

## Estrutura do Repositório

```text
media-window-list@gOliveiraSR/
├── applet.js             # Lógica principal, menu de preview, DND e integração MPRIS2
├── icon.png              # Ícone do applet com fundo transparente
├── metadata.json         # Manifesto do applet para o Cinnamon
├── settings-schema.json  # Esquema da janela de configurações
├── stylesheet.css        # Regras de estilo St/Clutter isoladas
└── po/                   # Template Gettext (.pot) e traduções (.po) (opcional)
```

## Tradução

Os textos do `settings-schema.json` e dos menus do applet seguem o fluxo padrão Gettext do Cinnamon (`po/<uuid>.pot` e `po/<idioma>.po`). Para testar uma tradução localmente:

```bash
mkdir -p ~/.local/share/locale/pt_BR/LC_MESSAGES/
msgfmt po/pt_BR.po -o ~/.local/share/locale/pt_BR/LC_MESSAGES/media-window-list@gOliveiraSR.mo
```

Recarregue o Cinnamon após compilar o arquivo `.mo`.

## Desenvolvimento e Solução de Problemas

- **Uso do `test-applet`:** O utilitário `test-applet` do repositório `cinnamon-spices-applets` adiciona o prefixo `devtest` ao diretório/UUID em tempo de execução, o que pode gerar divergência e erros com a constante estática `UUID` passada ao `Settings.AppletSettings`. Para testar com o identificador final, copie ou crie um link simbólico da pasta diretamente em `~/.local/share/cinnamon/applets/media-window-list@gOliveiraSR`.
- **Inspeção de erros:** As falhas são registradas via `global.logError` com o prefixo `media-window-list@gOliveiraSR:`. Consulte o Looking Glass (`Alt + F2` → `lg` → `Enter`) ou o arquivo `~/.xsession-errors`.
- **Conflitos de estilo:** Como muitos temas do Cinnamon definem regras para as classes padrão `.window-list-*`, mantenha os seletores personalizados em `stylesheet.css` com prefixo exclusivo do applet para evitar recálculos de layout em loop ao passar o mouse.

## Contribuições

Issues e pull requests são bem-vindos. Ao relatar um problema, inclua a versão do Cinnamon, o tema em uso e quaisquer linhas com o prefixo `media-window-list@gOliveiraSR:` presentes no `~/.xsession-errors` ou no Looking Glass.
