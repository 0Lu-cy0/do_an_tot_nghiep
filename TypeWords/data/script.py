#!/usr/bin/env python3
"""
VDict Crawler v2 - Thu thập dữ liệu từ vựng Anh - Việt từ vdict.com

Cải tiến so với bản trước:
- Parser dựa trên cấu trúc HTML THẬT đã kiểm chứng (không còn đoán mò):
    <header class="word-entry-hero">          -> từ khóa + phiên âm
    <div class="word-entry-definition">
        <div id="academicDefinition">...</div>  -> nghĩa từ điển truyền thống
        <div id="friendlyDefinition">...</div>  -> nghĩa do AI diễn giải
- URL được encode đúng chuẩn (urllib.parse.quote), tránh lỗi với từ có
  khoảng trắng / ký tự đặc biệt.
- Checkpoint và kết quả được ghi AN TOÀN khi chạy đa luồng (dùng Lock),
  và ghi theo kiểu APPEND (JSONL) thay vì rewrite toàn bộ mỗi lần
  -> không mất dữ liệu nếu chương trình bị dừng giữa chừng, và không bị
  chậm dần khi danh sách từ lớn.
- Rate limit đúng nghĩa: giới hạn tổng số request/giây trên toàn bộ các
  luồng, thay vì mỗi luồng tự sleep độc lập.

Cài đặt:
    pip install requests beautifulsoup4 lxml

Sử dụng:
    python3 vdict_crawler.py -i words.txt -o vdict_data --threads 3 --delay 1.0
"""

import os
import re
import sys
import json
import time
import logging
import argparse
import threading
import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry
from urllib.parse import quote
from bs4 import BeautifulSoup
from typing import Dict, List, Optional, Set
from concurrent.futures import ThreadPoolExecutor, as_completed

# ======================== CẤU HÌNH ========================
SEARCH_URL = "https://vdict.com/?q={word}"
DEFAULT_USER_AGENTS = [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36",
]
DEFAULT_HEADERS = {
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
    "Accept-Language": "vi,en;q=0.9",
    "Connection": "keep-alive",
}


# ======================== LOGGING ========================
def setup_logging(log_file: str):
    logger = logging.getLogger("vdict")
    logger.setLevel(logging.INFO)
    logger.handlers.clear()
    fmt = logging.Formatter("%(asctime)s [%(levelname)s] %(message)s")

    fh = logging.FileHandler(log_file, encoding="utf-8")
    fh.setFormatter(fmt)
    logger.addHandler(fh)

    sh = logging.StreamHandler(sys.stdout)
    sh.setFormatter(fmt)
    logger.addHandler(sh)

    return logger


# ======================== UTILITY ========================
def load_word_list(file_path: str) -> List[str]:
    words = []
    with open(file_path, "r", encoding="utf-8") as f:
        for line in f:
            w = line.strip()
            if w:
                words.append(w)
    return words


def load_checkpoint(checkpoint_file: str) -> Set[str]:
    if os.path.exists(checkpoint_file):
        with open(checkpoint_file, "r", encoding="utf-8") as f:
            return set(line.strip() for line in f if line.strip())
    return set()


def ensure_dir(directory: str):
    os.makedirs(directory, exist_ok=True)


def clean_text(text: str) -> str:
    if not text:
        return ""
    return re.sub(r"\s+", " ", text).strip()


# ======================== PARSER (đã kiểm chứng trên HTML thật) ========================
def _parse_meaning_item(li) -> Dict:
    meaning_value = li.find("div", class_="meaning-value", recursive=False)

    label = None
    text = ""
    if meaning_value:
        strong = meaning_value.find("strong")
        full_text = clean_text(meaning_value.get_text(" ", strip=True))
        if strong:
            label = clean_text(strong.get_text(" ", strip=True)).rstrip(":").strip()
        text = full_text
    else:
        text = clean_text(li.get_text(" ", strip=True))

    examples: List[str] = []
    examples_list = li.find("ul", class_="examples-list", recursive=False)
    if examples_list:
        for ex_li in examples_list.find_all("li", class_="example", recursive=False):
            ex_text = clean_text(ex_li.get_text(" ", strip=True))
            if ex_text:
                examples.append(ex_text)

    return {"label": label, "text": text, "examples": examples}


def _parse_word_type_section(section_div) -> List[Dict]:
    groups = []
    current_title = None

    for child in section_div.find_all(["div", "ol", "ul"], recursive=False):
        classes = child.get("class") or []
        if "word-type" in classes:
            current_title = clean_text(child.get_text(" ", strip=True))
        elif "meanings-list" in classes:
            items = [
                _parse_meaning_item(li)
                for li in child.find_all("li", class_="meaning", recursive=False)
            ]
            groups.append({"title": current_title, "items": items})

    return groups


def _parse_definition_block(block) -> List[Dict]:
    if block is None:
        return []
    sections = []
    for sec in block.select(".word-type-section"):
        groups = _parse_word_type_section(sec)
        if groups:
            sections.append(groups)
    return sections


def _extract_audio_url(hero) -> Optional[str]:
    """
    Nút phát âm có onclick="playAudio('{word_id}', '{dict_id}')".
    File âm thanh thật nằm ở: https://audio.vdict.com/{dict_id}/{word_id}.mp3
    (xác nhận thủ công qua DevTools Network tab trên trang thật).
    """
    btn = hero.find("button", class_="audio-player")
    if not btn:
        return None
    onclick = btn.get("onclick", "")
    m = re.search(r"playAudio\(\s*'(\d+)'\s*,\s*'(\d+)'\s*\)", onclick)
    if not m:
        return None
    word_id, dict_id = m.group(1), m.group(2)
    return f"https://audio.vdict.com/{dict_id}/{word_id}.mp3"


def parse_vdict_page(html: str, word: str) -> Optional[Dict]:
    """
    Trả về None nếu trang không có nội dung từ (không tìm thấy từ khóa).
    """
    soup = BeautifulSoup(html, "lxml")

    hero = soup.find("header", class_="word-entry-hero")
    definition_wrap = soup.find("div", class_="word-entry-definition")

    if hero is None or definition_wrap is None:
        return None

    h1 = hero.find("h1")
    word_title = clean_text(h1.get_text()) if h1 else word

    pron_div = hero.find("div", class_="pronunciation")
    pronunciation = clean_text(pron_div.get_text()) if pron_div else None

    audio_url = _extract_audio_url(hero)

    friendly_block = definition_wrap.find("div", id="friendlyDefinition")
    academic_block = definition_wrap.find("div", id="academicDefinition")

    friendly_sections = _parse_definition_block(friendly_block)
    academic_sections = _parse_definition_block(academic_block)

    if not friendly_sections and not academic_sections:
        academic_sections = _parse_definition_block(definition_wrap)

    if not friendly_sections and not academic_sections:
        # Có trang (hero + definition_wrap tồn tại) nhưng không parse được gì
        # -> coi như thất bại để không lưu bản ghi rỗng.
        return None

    return {
        "word": word_title,
        "pronunciation": pronunciation,
        "audio_url": audio_url,
        "academic_definition": academic_sections,
        "friendly_definition": friendly_sections,
    }


# ======================== RATE LIMITER (giới hạn tốc độ toàn cục) ========================
class RateLimiter:
    """Giới hạn số request/giây trên TẤT CẢ các luồng cộng lại."""

    def __init__(self, min_interval: float):
        self.min_interval = min_interval
        self._lock = threading.Lock()
        self._last_call = 0.0

    def wait(self):
        with self._lock:
            now = time.monotonic()
            elapsed = now - self._last_call
            sleep_for = self.min_interval - elapsed
            if sleep_for > 0:
                time.sleep(sleep_for)
            self._last_call = time.monotonic()


# ======================== CRAWLER ========================
class VDictCrawler:
    def __init__(self, config: dict):
        self.config = config
        self.output_dir = config.get("output_dir", "vdict_data")
        self.threads = config.get("threads", 3)
        self.retries = config.get("retries", 3)
        self.timeout = config.get("timeout", 30)
        self.download_audio = config.get("download_audio", False)
        self.audio_dir = os.path.join(self.output_dir, "audio")

        # delay ở đây là khoảng cách TỐI THIỂU giữa 2 request bất kỳ,
        # tính chung cho toàn bộ các luồng (không phải mỗi luồng tự sleep).
        self.rate_limiter = RateLimiter(min_interval=config.get("delay", 1.0))

        ensure_dir(self.output_dir)
        if self.download_audio:
            ensure_dir(self.audio_dir)

        self.checkpoint_file = os.path.join(self.output_dir, "checkpoint.txt")
        self.failed_file = os.path.join(self.output_dir, "failed_words.txt")
        self.data_file = os.path.join(self.output_dir, "vdict_data.jsonl")
        self.logger = setup_logging(os.path.join(self.output_dir, "vdict_scrape.log"))

        self.words = load_word_list(config["input_file"])
        self.checkpoint = load_checkpoint(self.checkpoint_file)

        # Lock riêng cho từng loại tài nguyên dùng chung giữa các luồng
        self._checkpoint_lock = threading.Lock()
        self._data_file_lock = threading.Lock()
        self._failed_lock = threading.Lock()

        self.success_count = 0
        self.failed_count = 0

        self.session = requests.Session()
        retry_strategy = Retry(
            total=self.retries,
            backoff_factor=1,
            status_forcelist=[429, 500, 502, 503, 504],
            allowed_methods=["GET"],
        )
        adapter = HTTPAdapter(max_retries=retry_strategy, pool_maxsize=self.threads * 2)
        self.session.mount("http://", adapter)
        self.session.mount("https://", adapter)

    def _get_headers(self) -> dict:
        import random

        headers = DEFAULT_HEADERS.copy()
        headers["User-Agent"] = random.choice(DEFAULT_USER_AGENTS)
        return headers

    def fetch_word(self, word: str) -> Optional[str]:
        self.rate_limiter.wait()
        url = SEARCH_URL.format(word=quote(word))
        try:
            resp = self.session.get(
                url, headers=self._get_headers(), timeout=self.timeout, allow_redirects=True
            )
            if resp.status_code == 200:
                return resp.text
            self.logger.warning(f"Status {resp.status_code} cho '{word}'")
            return None
        except Exception as e:
            self.logger.error(f"Lỗi khi tải '{word}': {e}")
            return None

    def download_audio_file(self, word: str, audio_url: str) -> Optional[str]:
        """Tải file mp3 phát âm, lưu tên theo từ. Trả về đường dẫn local (hoặc None nếu lỗi)."""
        if not audio_url:
            return None

        safe_name = re.sub(r'[^\w\-]', '_', word)
        local_path = os.path.join(self.audio_dir, f"{safe_name}.mp3")

        if os.path.exists(local_path):
            return local_path

        self.rate_limiter.wait()
        try:
            resp = self.session.get(
                audio_url, headers=self._get_headers(), timeout=self.timeout
            )
            if resp.status_code == 200 and resp.content:
                with open(local_path, "wb") as f:
                    f.write(resp.content)
                return local_path
            self.logger.warning(f"Không tải được audio cho '{word}' (status {resp.status_code})")
            return None
        except Exception as e:
            self.logger.error(f"Lỗi tải audio cho '{word}': {e}")
            return None

    def _append_checkpoint(self, word: str):
        with self._checkpoint_lock:
            self.checkpoint.add(word)
            with open(self.checkpoint_file, "a", encoding="utf-8") as f:
                f.write(word + "\n")

    def _append_result(self, data: Dict):
        with self._data_file_lock:
            with open(self.data_file, "a", encoding="utf-8") as f:
                f.write(json.dumps(data, ensure_ascii=False) + "\n")

    def _append_failed(self, word: str):
        with self._failed_lock:
            with open(self.failed_file, "a", encoding="utf-8") as f:
                f.write(word + "\n")

    def process_word(self, word: str) -> bool:
        if word in self.checkpoint:
            return True

        html = self.fetch_word(word)
        if html is None:
            self._append_failed(word)
            self.failed_count += 1
            return False

        data = parse_vdict_page(html, word)
        if data is None:
            self._append_failed(word)
            self.failed_count += 1
            self.logger.warning(f"Không tìm thấy dữ liệu cho '{word}'")
            return False

        if self.download_audio and data.get("audio_url"):
            local_path = self.download_audio_file(word, data["audio_url"])
            data["audio_local_path"] = local_path

        self._append_result(data)
        self._append_checkpoint(word)
        self.success_count += 1
        self.logger.info(f"Thành công: '{word}'")
        return True

    def run(self):
        words_to_process = [w for w in self.words if w not in self.checkpoint]
        if not words_to_process:
            self.logger.info("Tất cả các từ đã được xử lý trước đó.")
            return

        self.logger.info(f"Bắt đầu xử lý {len(words_to_process)} từ...")

        with ThreadPoolExecutor(max_workers=self.threads) as executor:
            futures = {executor.submit(self.process_word, w): w for w in words_to_process}
            for future in as_completed(futures):
                word = futures[future]
                try:
                    future.result()
                except Exception as e:
                    self.logger.error(f"Exception khi xử lý '{word}': {e}")
                    self._append_failed(word)
                    self.failed_count += 1

        self.logger.info(
            f"Hoàn tất. Thành công: {self.success_count}, Thất bại: {self.failed_count}. "
            f"Dữ liệu lưu tại: {self.data_file}"
        )


# ======================== MAIN ========================
def main():
    parser = argparse.ArgumentParser(description="VDict Crawler v2")
    parser.add_argument("-i", "--input", required=True, help="File danh sách từ (mỗi dòng một từ)")
    parser.add_argument("-o", "--output", default="vdict_data", help="Thư mục output")
    parser.add_argument("-t", "--threads", type=int, default=3, help="Số luồng đồng thời")
    parser.add_argument(
        "--delay", type=float, default=1.0,
        help="Khoảng cách tối thiểu (giây) giữa 2 request bất kỳ, tính chung toàn bộ luồng"
    )
    parser.add_argument("--retries", type=int, default=3, help="Số lần thử lại khi lỗi mạng")
    parser.add_argument("--timeout", type=int, default=30, help="Timeout mỗi request (giây)")
    parser.add_argument(
        "--download-audio", action="store_true",
        help="Tải luôn file mp3 phát âm cho mỗi từ (lưu vào thư mục output/audio)"
    )

    args = parser.parse_args()

    config = {
        "input_file": args.input,
        "output_dir": args.output,
        "threads": args.threads,
        "delay": args.delay,
        "retries": args.retries,
        "timeout": args.timeout,
        "download_audio": args.download_audio,
    }

    crawler = VDictCrawler(config)
    crawler.run()


if __name__ == "__main__":
    main()