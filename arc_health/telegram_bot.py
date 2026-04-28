from __future__ import annotations

import argparse
import html
import json
import logging
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from .monitor import run_monitor
from .web import InputError, RateLimiter, WebConfig, _parse_target_request


LOGGER = logging.getLogger("arc_health.telegram_bot")
USER_AGENT = "arc-health-telegram-bot/0.1"


@dataclass(slots=True)
class TelegramBotConfig:
    bot_token_file: Path
    api_base_url: str
    network: str
    expected_chain_id: int | None
    timeout_seconds: float
    stall_threshold_seconds: float
    high_latency_ms: float
    state_dir: Path
    allow_private_targets: bool
    poll_timeout_seconds: int
    rate_limit_requests: int
    rate_limit_window_seconds: int
    allowed_chat_ids: set[int]
    clear_webhook_on_start: bool


class TelegramBotApp:
    def __init__(self, config: TelegramBotConfig) -> None:
        self.config = config
        self.state_dir = config.state_dir
        self.state_dir.mkdir(parents=True, exist_ok=True)
        self._offset_file = self.state_dir / "telegram-offset.json"
        self._targets_state_dir = self.state_dir / "targets"
        self._targets_state_dir.mkdir(parents=True, exist_ok=True)
        self._token = config.bot_token_file.read_text(encoding="utf-8").strip()
        if not self._token:
            raise ValueError("Telegram bot token file is empty.")
        self._api_base = config.api_base_url.rstrip("/")
        self._offset = self._load_offset()
        self._rate_limiter = RateLimiter(
            limit=config.rate_limit_requests,
            window_seconds=config.rate_limit_window_seconds,
        )
        self._probe_defaults = WebConfig(
            bind_host="127.0.0.1",
            bind_port=0,
            network=config.network,
            expected_chain_id=config.expected_chain_id,
            timeout_seconds=config.timeout_seconds,
            stall_threshold_seconds=config.stall_threshold_seconds,
            high_latency_ms=config.high_latency_ms,
            state_dir=self._targets_state_dir,
            allow_private_targets=config.allow_private_targets,
            rate_limit_requests=config.rate_limit_requests,
            rate_limit_window_seconds=config.rate_limit_window_seconds,
        )

    def run_forever(self) -> None:
        self.ensure_polling_ready()
        LOGGER.info("Telegram bot polling started.")
        while True:
            try:
                handled = self.poll_once()
                if handled == 0:
                    time.sleep(1)
            except KeyboardInterrupt:  # pragma: no cover - normal shutdown
                raise
            except Exception as exc:  # pragma: no cover - resilience loop
                LOGGER.exception("Telegram bot loop failed: %s", exc)
                time.sleep(5)

    def ensure_polling_ready(self) -> None:
        webhook_info = self._api_request("getWebhookInfo")
        webhook_url = str(webhook_info.get("url") or "").strip()
        if not webhook_url:
            return
        if self.config.clear_webhook_on_start:
            LOGGER.warning("Webhook is set; deleting it so getUpdates can work.")
            self._api_request("deleteWebhook", {"drop_pending_updates": False})
            return
        raise RuntimeError(
            "Telegram webhook is currently set for this bot. "
            "Clear it or start the bot with --clear-webhook-on-start."
        )

    def poll_once(self) -> int:
        updates = self._api_request(
            "getUpdates",
            {
                "offset": self._offset,
                "timeout": self.config.poll_timeout_seconds,
                "allowed_updates": ["message"],
            },
            timeout=self.config.poll_timeout_seconds + 10,
        )
        if not isinstance(updates, list):
            raise RuntimeError("Telegram API returned unexpected getUpdates payload.")

        handled = 0
        for update in updates:
            update_id = int(update.get("update_id", 0))
            if update_id >= self._offset:
                self._offset = update_id + 1
            self.handle_update(update)
            handled += 1

        if handled:
            self._save_offset(self._offset)
        return handled

    def handle_update(self, update: dict[str, Any]) -> None:
        message = update.get("message")
        if not isinstance(message, dict):
            return

        chat = message.get("chat") or {}
        chat_id = int(chat.get("id", 0))
        if chat_id == 0:
            return

        if self.config.allowed_chat_ids and chat_id not in self.config.allowed_chat_ids:
            self.send_message(
                chat_id,
                "This bot is not configured to serve this chat. "
                "Add the chat ID to the allowed list and restart the bot.",
            )
            return

        text = str(message.get("text") or "").strip()
        if not text:
            return

        allowed, retry_after = self._rate_limiter.allow(str(chat_id))
        if not allowed:
            self.send_message(
                chat_id,
                f"Too many requests. Try again in {retry_after} seconds.",
            )
            return

        command, argument_text = _split_command(text)
        if command in {"/start", "/help"}:
            self.send_message(chat_id, self._help_text())
            return

        if command in {"/check", "/status"}:
            query = argument_text
        elif command:
            self.send_message(chat_id, self._help_text())
            return
        else:
            query = text

        if not query:
            self.send_message(chat_id, self._help_text())
            return

        try:
            payload = self._build_payload(query)
            target = _parse_target_request(payload, self._probe_defaults)
            snapshot = run_monitor(target.monitor_config)
        except InputError as exc:
            self.send_message(chat_id, f"Input error: {html.escape(str(exc))}")
            return
        except Exception as exc:  # pragma: no cover - defensive
            LOGGER.exception("Failed to check node from Telegram request: %s", exc)
            self.send_message(
                chat_id,
                "The bot could not complete the health check right now. Check server logs and try again.",
            )
            return

        self.send_message(chat_id, render_telegram_check_message(target.display_host, target.resolved_host, snapshot))

    def send_message(self, chat_id: int, text: str) -> None:
        self._api_request(
            "sendMessage",
            {
                "chat_id": chat_id,
                "text": text,
                "parse_mode": "HTML",
                "disable_web_page_preview": True,
            },
        )

    def _help_text(self) -> str:
        network = html.escape(self.config.network)
        chain_id = (
            "not set"
            if self.config.expected_chain_id is None
            else html.escape(str(self.config.expected_chain_id))
        )
        return (
            "<b>Arc node checker bot</b>\n"
            f"Default network: <code>{network}</code>\n"
            f"Expected chain ID: <code>{chain_id}</code>\n\n"
            "Send one of these commands:\n"
            "<code>/check https://node.example.com/arc-rpc</code>\n"
            "<code>/check 203.0.113.24</code>\n"
            "<code>/check node.example.com 8545 9001 29000</code>\n"
            "<code>/check 203.0.113.24 8545 - -</code>\n\n"
            "You can also send only an IP, hostname, or HTTPS RPC URL.\n"
            "Use <code>-</code> for metrics ports or metrics URLs if the endpoint is not public."
        )

    def _build_payload(self, query: str) -> dict[str, Any]:
        parts = query.split()
        if not parts:
            raise InputError("Usage: /check <https_rpc_url> or /check <host> [rpc_port] [execution_metrics_port|-] [consensus_metrics_port|-]")

        if "://" in parts[0]:
            if len(parts) > 3:
                raise InputError("Too many arguments. Use: /check <https_rpc_url> [execution_metrics_url|-] [consensus_metrics_url|-]")
            payload = {
                "rpc_url": _parse_cli_https_url(parts[0], "rpc_url"),
                "network": self.config.network,
                "expected_chain_id": self.config.expected_chain_id,
                "timeout_seconds": self.config.timeout_seconds,
            }
            if len(parts) >= 2:
                payload["execution_metrics_url"] = _parse_cli_optional_https_url(parts[1], "execution_metrics_url")
            if len(parts) >= 3:
                payload["consensus_metrics_url"] = _parse_cli_optional_https_url(parts[2], "consensus_metrics_url")
            return payload

        if len(parts) > 4:
            raise InputError("Too many arguments. Use: /check <host> [rpc_port] [execution_metrics_port|-] [consensus_metrics_port|-]")

        payload: dict[str, Any] = {
            "host": parts[0],
            "network": self.config.network,
            "expected_chain_id": self.config.expected_chain_id,
            "timeout_seconds": self.config.timeout_seconds,
        }
        if len(parts) >= 2:
            payload["rpc_port"] = _parse_cli_port(parts[1], "rpc_port")
        if len(parts) >= 3:
            payload["execution_metrics_port"] = _parse_cli_optional_port(parts[2], "execution_metrics_port")
        if len(parts) >= 4:
            payload["consensus_metrics_port"] = _parse_cli_optional_port(parts[3], "consensus_metrics_port")
        return payload

    def _api_request(
        self,
        method: str,
        payload: dict[str, Any] | None = None,
        *,
        timeout: int | float | None = None,
    ) -> Any:
        request_timeout = self.config.poll_timeout_seconds + 10 if timeout is None else timeout
        url = f"{self._api_base}/bot{self._token}/{method}"
        body = None
        headers = {
            "Accept": "application/json",
            "User-Agent": USER_AGENT,
        }
        if payload is not None:
            body = json.dumps(payload).encode("utf-8")
            headers["Content-Type"] = "application/json"

        request = Request(url, data=body, headers=headers, method="POST")
        try:
            with urlopen(request, timeout=request_timeout) as response:
                raw = response.read().decode("utf-8")
        except HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"Telegram API HTTP error for {method}: {exc.code} {detail}") from exc
        except URLError as exc:
            raise RuntimeError(f"Telegram API request failed for {method}: {exc}") from exc

        decoded = json.loads(raw)
        if not decoded.get("ok"):
            raise RuntimeError(f"Telegram API error for {method}: {decoded}")
        return decoded.get("result")

    def _load_offset(self) -> int:
        if not self._offset_file.exists():
            return 0
        try:
            data = json.loads(self._offset_file.read_text(encoding="utf-8"))
            return int(data.get("offset", 0))
        except (OSError, ValueError, json.JSONDecodeError):
            return 0

    def _save_offset(self, offset: int) -> None:
        self._offset_file.write_text(json.dumps({"offset": offset}, indent=2), encoding="utf-8")


def render_telegram_check_message(display_host: str, resolved_host: str, snapshot: dict[str, Any]) -> str:
    overall = snapshot["overall"]
    rpc = snapshot["checks"]["rpc"]
    execution = snapshot["checks"]["execution_metrics"]
    consensus = snapshot["checks"]["consensus_metrics"]
    block = snapshot["block_observation"]
    services = snapshot["services"]

    lines = [
        f"<b>Arc node check: {html.escape(overall['status'].upper())}</b>",
        f"Target: <code>{html.escape(display_host)}</code>",
    ]
    if resolved_host != display_host:
        lines.append(f"Resolved IP: <code>{html.escape(resolved_host)}</code>")
    lines.extend(
        [
            f"Network: <code>{html.escape(snapshot['network'])}</code>",
            "",
            f"RPC: {html.escape(_format_check(rpc, include_block=True))}",
            f"EL metrics: {html.escape(_format_check(execution))}",
            f"CL metrics: {html.escape(_format_check(consensus))}",
            f"Execution service: <b>{'up' if services['execution']['up'] else 'down'}</b>",
            f"Consensus service: <b>{'up' if services['consensus']['up'] else 'down'}</b>",
        ]
    )

    if block["block_number"] is not None:
        progression = "progressing" if block["progressing"] else "stalled"
        lines.append(
            "Block: "
            f"<code>{html.escape(str(block['block_number']))}</code> "
            f"({html.escape(progression)})"
        )

    lines.extend(["", f"Summary: {html.escape(overall['summary'])}"])

    notes = list(overall["notes"])
    if notes:
        lines.append("Notes:")
        for note in notes[:5]:
            lines.append(f"- {html.escape(note)}")

    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description="Arc node Telegram checker bot")
    parser.add_argument(
        "--bot-token-file",
        required=True,
        help="Path to the Telegram bot token file.",
    )
    parser.add_argument(
        "--api-base-url",
        default="https://api.telegram.org",
        help="Telegram Bot API base URL.",
    )
    parser.add_argument("--network", default="arc-testnet", help="Default network label.")
    parser.add_argument("--expected-chain-id", type=int, default=5042002, help="Expected Arc chain ID.")
    parser.add_argument("--timeout-seconds", type=float, default=5.0, help="Probe timeout for node checks.")
    parser.add_argument("--stall-threshold-seconds", type=float, default=180.0, help="Block stall threshold.")
    parser.add_argument("--high-latency-ms", type=float, default=1500.0, help="RPC latency threshold.")
    parser.add_argument("--state-dir", default=".state/telegram-bot", help="State directory for offsets and per-target snapshots.")
    parser.add_argument(
        "--allow-private-targets",
        action="store_true",
        help="Allow private and loopback targets. Keep disabled for public bots.",
    )
    parser.add_argument("--poll-timeout-seconds", type=int, default=30, help="Telegram getUpdates long-poll timeout.")
    parser.add_argument("--rate-limit-requests", type=int, default=10, help="Checks per chat in the window.")
    parser.add_argument("--rate-limit-window-seconds", type=int, default=60, help="Rate-limit window size in seconds.")
    parser.add_argument(
        "--allowed-chat-id",
        dest="allowed_chat_ids",
        action="append",
        type=int,
        default=[],
        help="Restrict the bot to specific Telegram chat IDs. Repeat the flag to allow multiple chats.",
    )
    parser.add_argument(
        "--clear-webhook-on-start",
        action="store_true",
        help="Delete an existing Telegram webhook at startup so long polling can work.",
    )
    parser.add_argument(
        "--log-level",
        default="INFO",
        choices=["DEBUG", "INFO", "WARNING", "ERROR"],
        help="Python log level.",
    )
    args = parser.parse_args()

    logging.basicConfig(
        level=getattr(logging, args.log_level),
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )

    app = TelegramBotApp(
        TelegramBotConfig(
            bot_token_file=Path(args.bot_token_file),
            api_base_url=args.api_base_url,
            network=args.network,
            expected_chain_id=args.expected_chain_id,
            timeout_seconds=args.timeout_seconds,
            stall_threshold_seconds=args.stall_threshold_seconds,
            high_latency_ms=args.high_latency_ms,
            state_dir=Path(args.state_dir),
            allow_private_targets=args.allow_private_targets,
            poll_timeout_seconds=args.poll_timeout_seconds,
            rate_limit_requests=args.rate_limit_requests,
            rate_limit_window_seconds=args.rate_limit_window_seconds,
            allowed_chat_ids=set(args.allowed_chat_ids),
            clear_webhook_on_start=args.clear_webhook_on_start,
        )
    )
    app.run_forever()
    return 0


def _split_command(text: str) -> tuple[str | None, str]:
    if not text.startswith("/"):
        return None, text
    first, _, rest = text.partition(" ")
    command = first.split("@", 1)[0]
    return command, rest.strip()


def _parse_cli_port(value: str, field_name: str) -> int:
    try:
        port = int(value)
    except ValueError as exc:
        raise InputError(f"{field_name} must be a valid TCP port.") from exc
    if not 1 <= port <= 65535:
        raise InputError(f"{field_name} must be between 1 and 65535.")
    return port


def _parse_cli_optional_port(value: str, field_name: str) -> int | None:
    if value.lower() in {"-", "none", "off", "null"}:
        return None
    return _parse_cli_port(value, field_name)


def _parse_cli_https_url(value: str, field_name: str) -> str:
    candidate = value.strip()
    if not candidate.lower().startswith("https://"):
        raise InputError(f"{field_name} must start with https://")
    return candidate


def _parse_cli_optional_https_url(value: str, field_name: str) -> str | None:
    if value.lower() in {"-", "none", "off", "null"}:
        return None
    return _parse_cli_https_url(value, field_name)


def _format_check(check: dict[str, Any], *, include_block: bool = False) -> str:
    if not check["configured"]:
        return "Not configured"
    if not check["success"]:
        return f"Failed ({check['status']})"
    parts = ["Reachable"]
    latency_ms = check.get("latency_ms")
    if latency_ms is not None:
        parts.append(f"{float(latency_ms):.1f} ms")
    if include_block and check.get("block_number") is not None:
        parts.append(f"block {check['block_number']}")
    return " | ".join(parts)


if __name__ == "__main__":
    raise SystemExit(main())
