import math

from tayo.config import EMBEDDING_DIM
from tayo.vector.embedder import LocalKoreanEmbedder, to_pgvector_literal


def _cosine_similarity(a: list[float], b: list[float]) -> float:
    return sum(x * y for x, y in zip(a, b, strict=True))


def test_local_embedder_dimension_and_unit_norm() -> None:
    embedder = LocalKoreanEmbedder()
    vec = embedder.embed("마곡역 도로 공사로 601번 임시 우회 운행")

    assert len(vec) == EMBEDDING_DIM
    norm = math.sqrt(sum(v * v for v in vec))
    assert math.isclose(norm, 1.0, rel_tol=1e-6)
    literal = to_pgvector_literal(vec)
    assert literal.startswith("[") and literal.endswith("]")


def test_semantic_ranking_for_gangseo_bus_queries() -> None:
    embedder = LocalKoreanEmbedder()

    doc_detour = embedder.embed(
        "[우회운행] 601번 마곡역 인근 공항대로 도로 포장 공사로 인한 임시 우회 운행 안내"
    )
    doc_airport = embedder.embed(
        "[공항안내] 김포공항 국내선·국제선 청사 경유 공항리무진 승차장 위치 및 배차 안내"
    )
    doc_snow = embedder.embed(
        "[기상·통제] 강서구 화곡동·우장산 고지대 폭설 및 도로 결빙 시 마을버스 우회 운행 기준"
    )

    q_magok = embedder.embed("마곡역 공사 때문에 우회하는 버스 있어?", task_type="query")
    q_airport = embedder.embed("김포공항 리무진 어디서 타?", task_type="query")
    q_snow = embedder.embed("눈 많이 오면 화곡동 마을버스 어떻게 다녀?", task_type="query")

    assert _cosine_similarity(q_magok, doc_detour) > _cosine_similarity(q_magok, doc_airport)
    assert _cosine_similarity(q_airport, doc_airport) > _cosine_similarity(q_airport, doc_detour)
    assert _cosine_similarity(q_snow, doc_snow) > _cosine_similarity(q_snow, doc_airport)
