
from app.utils.write_worker import _process_entry

"""Background worker that drains Redis Stream and writes to PG.
Started in lifespan; checks Redis connection first.
"""

import asyncio
import logging
import sys

from redis.exceptions import RedisError
from redis.exceptions import TimeoutError as RedisTimeout

from app.core.exceptions import CustomException
from app.services.redis import get_redis
from app.services.write_queue import GROUP, STREAM, ensure_group

logger = logging.getLogger("markom.write_worker")

# reuse TABLE_MAP from generic
import uuid

CONSUMER = f"worker-{uuid.uuid4().hex[:8]}"
BATCH = 20
BLOCK_MS = 2000




async def write_worker_loop() -> None:
    # check redis first
    client = get_redis()
    if client is None:
        logger.warning("write_worker: no redis, sleeping 5s and retry")
        await asyncio.sleep(5)
        return
    try:
        await client.ping()
    except Exception as e:
        logger.warning("write_worker: redis ping failed %s", e)
        await asyncio.sleep(5)
        return

    await ensure_group()
    logger.info("write_worker: started consumer %s group %s stream %s", CONSUMER, GROUP, STREAM)
    while True:
        try:
            # XREADGROUP with block — timeout is normal (no new messages)
            res = await client.xreadgroup(
                GROUP, CONSUMER, {STREAM: ">"}, count=BATCH, block=BLOCK_MS
            )
            if not res:
                continue
            for _stream, entries in res:  # type: ignore[str-unpack]
                for entry_id, fields in entries:  # type: ignore[str-unpack, union-attr]
                    try:
                        await _process_entry(str(entry_id), fields)  # type: ignore[arg-type]
                        await client.xack(STREAM, GROUP, entry_id)
                        # optional trim
                    except Exception as e:
                        logger.error("write_worker: process %s failed: %s", entry_id, e)
                        # still ack to avoid loop, move to DLQ already
                        try:
                            await client.xack(STREAM, GROUP, entry_id)
                        except Exception:
                            pass
        except asyncio.CancelledError:
            logger.info("write_worker: cancelled")
            break
        except (RedisTimeout, TimeoutError) as e:
            # Redis read timeout — transient, just continue
            logger.debug("write_worker: redis timeout (transient): %s", e)
            await asyncio.sleep(0.5)
        except RedisError as e:
            # Other redis errors (connection refused, etc.) — back off longer
            logger.warning("write_worker: redis error (will retry): %s", e)
            await asyncio.sleep(3)
        except Exception as e:
            logger.error("write_worker loop error: %s", CustomException(e, sys))
            await asyncio.sleep(2)
