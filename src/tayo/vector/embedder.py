import hashlib
import math
import re
from typing import Literal, Protocol

import requests

from tayo.config import EMBEDDING_DIM, settings

TOKEN_PATTERN = re.compile(r"[가-힣a-zA-Z0-9]+")

# 교통·버스 도메인 핵심 동의어 확장 (로컬 임베더의 의미 검색 보강)
DOMAIN_SYNONYMS: dict[str, tuple[str, ...]] = {
    "우회": ("임시경로", "미정차", "통제", "공사", "변경"),
    "공사": ("포장", "정비", "통제", "우회", "도로"),
    "폐쇄": ("미정차", "이설", "정류소", "임시"),
    "이설": ("이동", "정류소", "변경", "위치"),
    "첫차": ("조기", "새벽", "시간표", "출발"),
    "막차": ("심야", "연장", "야간", "시간표"),
    "배차": ("간격", "증차", "감차", "혼잡", "출근"),
    "출근": ("혼잡", "증차", "배차", "러시아워"),
    "공항": ("김포공항", "인천공항", "리무진", "국제선", "국내선"),
    "폭설": ("제설", "결빙", "기상", "눈", "우회"),
    "집회": ("통제", "우회", "지연", "도심"),
    "환승": ("지하철", "연계", "정류소", "역"),
}


class Embedder(Protocol):
    model_name: str

    def embed(
            self,
            text: str,
            *,
            task_type: Literal["document", "query"] = "document",
    ) -> list[float]: ...


def l2_normalize(vector: list[float]) -> list[float]:
    norm = math.sqrt(sum(v * v for v in vector))
    if norm == 0.0:
        return vector
    return [v / norm for v in vector]


def to_pgvector_literal(vector: list[float]) -> str:
    """PostgreSQL vector 리터럴 문자열('[0.123456,...]')로 직렬화"""
    return "[" + ",".join(f"{v:.6f}" for v in vector) + "]"


class LocalKoreanEmbedder:
    """한국어 단어·서브워드(2/3-gram)·도메인 동의어 기반 768차원 결정적 임베더"""

    model_name = "local-ko-ngram-768"

    def __init__(self, dim: int = EMBEDDING_DIM) -> None:
        self.dim = dim

    def _extract_weighted_features(self, text: str) -> list[tuple[str, float]]:
        tokens = TOKEN_PATTERN.findall(text.lower())
        features: list[tuple[str, float]] = []

        for token in tokens:
            # 원 단어 가중치 (노선번호·역명 등 고유명사 강조)
            features.append((f"w:{token}", 2.2))

            # 한국어 조사·어미 변형에 강한 문자 2-gram / 3-gram
            if len(token) >= 2:
                for i in range(len(token) - 1):
                    features.append((f"g2:{token[i:i + 2]}", 1.0))
            if len(token) >= 3:
                for i in range(len(token) - 2):
                    features.append((f"g3:{token[i:i + 3]}", 1.3))

            # 도메인 동의어 확장
            for key, synonyms in DOMAIN_SYNONYMS.items():
                if key in token:
                    features.append((f"syn:{key}", 1.5))
                    for syn in synonyms:
                        features.append((f"syn:{syn}", 0.8))

        return features

    def embed(
            self,
            text: str,
            *,
            task_type: Literal["document", "query"] = "document",
    ) -> list[float]:
        del task_type  # 대칭 공간 사용
        vec = [0.0] * self.dim
        for feature, weight in self._extract_weighted_features(text):
            digest = hashlib.blake2b(feature.encode("utf-8"), digest_size=8).digest()
            raw_int = int.from_bytes(digest, "little")
            bucket = raw_int % self.dim
            sign = 1.0 if ((raw_int >> 63) & 1) == 0 else -1.0
            vec[bucket] += sign * weight
        return l2_normalize(vec)


class GeminiEmbedder:
    """Gemini Embedding API (gemini-embedding-001, 768차원 MRL + L2 정규화)."""

    model_name = "gemini-embedding-001-768"
    endpoint = (
        "https://generativelanguage.googleapis.com/v1beta/models/"
        "gemini-embedding-001:embedContent"
    )

    def __init__(self, api_key: str, dim: int = EMBEDDING_DIM) -> None:
        self.api_key = api_key
        self.dim = dim

    def embed(
            self,
            text: str,
            *,
            task_type: Literal["document", "query"] = "document",
    ) -> list[float]:
        gemini_task = (
            "RETRIEVAL_DOCUMENT" if task_type == "document" else "RETRIEVAL_QUERY"
        )
        response = requests.post(
            self.endpoint,
            params={"key": self.api_key},
            json={
                "content": {"parts": [{"text": text}]},
                "taskType": gemini_task,
                "outputDimensionality": self.dim,
            },
            timeout=15,
        )
        response.raise_for_status()
        values = response.json()["embedding"]["values"]
        return l2_normalize([float(v) for v in values])


def get_embedder() -> Embedder:
    provider = settings.embedding_provider.strip().lower()
    if provider == "gemini" and settings.gemini_api_key.strip():
        return GeminiEmbedder(settings.gemini_api_key.strip())
    return LocalKoreanEmbedder()
