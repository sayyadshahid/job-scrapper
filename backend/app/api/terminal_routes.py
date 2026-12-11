import asyncio
import fcntl
import json
import os
import pty
import signal
import struct
import termios

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

router = APIRouter()


def _set_winsize(fd: int, rows: int, cols: int) -> None:
    try:
        fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
    except Exception:
        pass


@router.websocket("/api/terminal/ws")
async def terminal_ws(websocket: WebSocket):
    await websocket.accept()

    master_fd, slave_fd = pty.openpty()
    shell = os.environ.get("SHELL", "/bin/bash")
    # Default to project root (parent of backend) when running from backend/.
    default_cwd = os.getcwd()
    if os.path.basename(default_cwd) == "backend" and os.path.isdir(os.path.dirname(default_cwd)):
        default_cwd = os.path.dirname(default_cwd)
    cwd = os.environ.get("TERMINAL_CWD") or default_cwd

    proc = None
    loop = asyncio.get_running_loop()
    output_queue: asyncio.Queue[bytes] = asyncio.Queue()

    def on_readable():
        try:
            data = os.read(master_fd, 4096)
        except OSError:
            data = b""
        if data:
            output_queue.put_nowait(data)
        else:
            # EOF
            try:
                output_queue.put_nowait(b"")
            except Exception:
                pass

    env = {**os.environ, "TERM": "xterm-256color", "COLORTERM": "truecolor"}
    # Start as login+interactive shell so user PATH/profile customizations (nvm, opencode, etc.) load.
    shell_name = os.path.basename(shell)
    args = [shell]
    if shell_name in ("bash", "zsh", "sh"):
        args = [shell, "-l", "-i"]
    elif shell_name == "fish":
        args = [shell, "-l", "-i"]

    try:
        proc = await asyncio.create_subprocess_exec(
            *args,
            stdin=slave_fd,
            stdout=slave_fd,
            stderr=slave_fd,
            cwd=cwd,
            env=env,
            preexec_fn=os.setsid,
        )
    except Exception:
        proc = await asyncio.create_subprocess_exec(
            shell,
            stdin=slave_fd,
            stdout=slave_fd,
            stderr=slave_fd,
            cwd=cwd,
            env=env,
            preexec_fn=os.setsid,
        )

    os.close(slave_fd)
    loop.add_reader(master_fd, on_readable)

    async def pump_output():
        while True:
            data = await output_queue.get()
            if data == b"":
                return
            try:
                await websocket.send_text(data.decode("utf-8", errors="replace"))
            except Exception:
                return

    sender = asyncio.create_task(pump_output())

    try:
        while True:
            msg = await websocket.receive_text()
            # support resize control messages as JSON
            if msg.startswith("{"):
                try:
                    obj = json.loads(msg)
                    if obj.get("type") == "resize":
                        rows = int(obj.get("rows", 24))
                        cols = int(obj.get("cols", 80))
                        _set_winsize(master_fd, rows, cols)
                        try:
                            os.killpg(os.getpgid(proc.pid), signal.SIGWINCH)
                        except Exception:
                            pass
                        continue
                except Exception:
                    pass
            try:
                os.write(master_fd, msg.encode("utf-8"))
            except OSError:
                break
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        try:
            loop.remove_reader(master_fd)
        except Exception:
            pass
        try:
            sender.cancel()
        except Exception:
            pass
        try:
            os.close(master_fd)
        except Exception:
            pass
        if proc and proc.returncode is None:
            try:
                os.killpg(os.getpgid(proc.pid), signal.SIGHUP)
            except Exception:
                pass
            try:
                proc.terminate()
            except Exception:
                pass
        try:
            await websocket.close()
        except Exception:
            pass
