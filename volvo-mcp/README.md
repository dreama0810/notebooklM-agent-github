# volvo-mcp

볼보 차량(EX90 등)을 Claude에 연결하는 MCP 서버입니다. [Volvo Cars API](https://developer.volvocars.com/apis/)의
Connected Vehicle, Energy, Location API를 사용합니다.

## 할 수 있는 것

| 도구 | 내용 |
| --- | --- |
| `list_vehicles` | 계정에 연결된 차량 VIN 목록 |
| `get_vehicle_details` | 모델, 연식, 색상, 배터리 용량 등 |
| `get_energy_state` | 배터리 잔량, 주행 가능 거리, 충전 상태, 충전 완료 예상 시간 |
| `get_energy_capabilities` | 이 차량이 지원하는 에너지 데이터 항목 |
| `get_vehicle_status` | 문/잠금, 창문, 주행거리계, 주행 통계, 타이어, 경고등, 정비 정보 등 |
| `get_location` | 마지막 차량 위치 |
| `send_command` | 잠금, 잠금 해제, 공조 켜기/끄기, 경적, 라이트 (기본 꺼짐) |

차량을 움직이는 기능(원격 주차 등)은 볼보 API에 없어서 지원하지 않습니다.

## 1. 볼보 API 키 발급 (본인이 직접)

1. <https://developer.volvocars.com> 에 Volvo ID로 로그인합니다. 차량이 등록된 Volvo ID여야 합니다.
2. 계정 메뉴에서 API application을 만들면 **VCC API key**가 발급됩니다. → `VOLVO_API_KEY`
3. 인증 방식은 둘 중 하나를 고릅니다.
   - **빠른 테스트**: 포털에서 테스트용 access token을 발급받아 `VOLVO_ACCESS_TOKEN`에 넣습니다.
     금방 만료되므로 그때마다 새로 발급해야 합니다.
   - **계속 사용**: application을 publish해서 **client id / client secret**을 받고,
     redirect URI로 `http://localhost:8765/callback`을 등록합니다. 그다음 한 번만 로그인합니다.

     ```bash
     VOLVO_CLIENT_ID=... VOLVO_CLIENT_SECRET=... npm run login
     ```

     출력된 주소를 브라우저에서 열어 로그인하면 토큰이 `~/.volvo-mcp/tokens.json`에 저장되고,
     이후에는 서버가 자동으로 갱신합니다. 포털이 localhost redirect를 허용하지 않으면 다른 주소를
     등록하고 `VOLVO_REDIRECT_URI`로 지정하세요. 로그인 후 이동한 주소를 붙여 넣으면 됩니다.

   잠금/해제, 경적, 위치는 볼보의 추가 승인이 필요한 제한 scope입니다. 승인받지 않았다면
   `VOLVO_SCOPES`로 요청 scope를 줄이세요.

## 2. 설치

Node.js 18 이상이 필요합니다.

```bash
cd volvo-mcp
npm install
```

## 3. Claude에 연결

Claude Code:

```bash
claude mcp add volvo \
  -e VOLVO_API_KEY=발급받은키 \
  -e VOLVO_CLIENT_ID=클라이언트ID \
  -e VOLVO_CLIENT_SECRET=클라이언트시크릿 \
  -- node /절대경로/volvo-mcp/src/server.js
```

Claude Desktop (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "volvo": {
      "command": "node",
      "args": ["/절대경로/volvo-mcp/src/server.js"],
      "env": {
        "VOLVO_API_KEY": "발급받은키",
        "VOLVO_CLIENT_ID": "클라이언트ID",
        "VOLVO_CLIENT_SECRET": "클라이언트시크릿"
      }
    }
  }
}
```

연결 후 "내 차 배터리 얼마나 남았어?", "문 잠겼는지 확인해줘"처럼 물어보면 됩니다.

## 환경 변수

| 변수 | 설명 |
| --- | --- |
| `VOLVO_API_KEY` | 필수. VCC API key |
| `VOLVO_ACCESS_TOKEN` | 테스트 토큰. 설정하면 OAuth 대신 이 값을 씁니다 |
| `VOLVO_CLIENT_ID`, `VOLVO_CLIENT_SECRET` | publish된 application의 OAuth 자격 증명 |
| `VOLVO_REDIRECT_URI` | 기본값 `http://localhost:8765/callback` |
| `VOLVO_SCOPES` | 요청할 scope (공백 구분). 기본값은 읽기 전체 + 제한 scope |
| `VOLVO_VIN` | 기본 차량 VIN. 차량이 한 대면 생략 가능 |
| `VOLVO_ENABLE_COMMANDS` | `1`이면 `send_command`를 켭니다. 실제 차량에 명령이 전송됩니다 |
| `VOLVO_TOKEN_FILE` | 토큰 저장 위치. 기본값 `~/.volvo-mcp/tokens.json` |

API 키, 시크릿, 토큰 파일은 저장소에 커밋하지 마세요.

## 테스트

```bash
npm test
```

가짜 볼보 API를 로컬에 띄워 도구 전체를 검증합니다. 실제 차량과의 통신은 검증하지 않습니다.
