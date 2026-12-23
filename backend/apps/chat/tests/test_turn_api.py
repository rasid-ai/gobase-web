"""POST /api/chat/sessions/{id}/turns — one question, the answer streamed (docs/adr/023).

The view is async, so these tests go through Django's AsyncClient. Each one
runs the request to the end and reads the whole stream, then asserts what the
SPA received and what the agent was sent.
"""

import json

import httpx
import pytest
from asgiref.sync import async_to_sync
from django.test import AsyncClient

from apps.accounts.models import ApiKey

from .conftest import AGENT_URL, ASSET, SESSION, TOKEN

URL = f"/api/chat/sessions/{SESSION}/turns"
AREA = "POLYGON((35.5 33.8, 35.6 33.8, 35.6 33.9, 35.5 33.8))"


def sse(*events: tuple[str, dict]) -> bytes:
    return "".join(f"event: {name}\ndata: {json.dumps(data)}\n\n" for name, data in events).encode()


def stream(*parts: bytes, then: Exception | None = None):
    """An agent stream that sends `parts`, then breaks with `then` if given."""

    async def body():
        for part in parts:
            yield part
        if then is not None:
            raise then

    return httpx.Response(200, headers={"content-type": "text/event-stream"}, content=body())


def ask(bearer: str | None, body: dict | None = None, method: str = "post"):
    """Send the request and read the stream; returns the response and its events."""

    async def go():
        client = AsyncClient()
        headers = {"Authorization": bearer} if bearer else {}
        if method == "post":
            response = await client.post(
                URL, data=body or {}, content_type="application/json", headers=headers
            )
        else:
            response = await client.get(URL, headers=headers)
        if not response.streaming:
            return response, None
        raw = b"".join([chunk async for chunk in response.streaming_content])
        return response, raw

    response, raw = async_to_sync(go)()
    if raw is None:
        return response, None
    events = []
    for block in raw.decode().split("\n\n"):
        for line in block.split("\n"):
            if line.startswith("data: "):
                events.append(json.loads(line.removeprefix("data: ")))
    return response, events


QUESTION = {"prompt": "What does the airport report say about security?"}
CUT_OFF = {"event": "error", "message": "The answer was cut off.", "incomplete": True}


def test_signing_in_is_required(db, fake_agent):
    response, _ = ask(None, QUESTION)

    assert response.status_code == 401
    assert fake_agent.requests == []


def test_a_bad_token_is_401(db, fake_agent):
    response, _ = ask("Bearer not-a-jwt", QUESTION)

    assert response.status_code == 401


def test_an_api_key_may_ask(user, fake_agent):
    # The one write a key is allowed (docs/adr/033): the add-in's chat.
    _, raw = ApiKey.issue(user, "a desktop client")

    response, _ = ask(f"Api-Key {raw}", QUESTION)

    assert response.status_code == 200
    assert len(fake_agent.requests) == 1
    assert f"/users/{user.pk}/" in str(fake_agent.requests[0].url)


def test_a_bad_api_key_may_not_ask(db, fake_agent):
    response, _ = ask("Api-Key gbk_000000000000_nope", QUESTION)

    assert response.status_code == 401
    assert fake_agent.requests == []


def test_only_post_asks(bearer, fake_agent):
    response, _ = ask(bearer, method="get")

    assert response.status_code == 405


def test_no_agent_url_is_503_before_any_call(bearer, fake_agent, settings):
    settings.AGENT_URL = ""

    response, _ = ask(bearer, QUESTION)

    assert response.status_code == 503
    assert fake_agent.requests == []


def test_an_empty_question_is_400(bearer, fake_agent):
    response, _ = ask(bearer, {"prompt": "   "})

    assert response.status_code == 400
    assert "prompt" in response.json()
    assert fake_agent.requests == []


def test_a_crossing_area_is_400(bearer, fake_agent):
    bowtie = "POLYGON((0 0, 1 1, 1 0, 0 1, 0 0))"

    response, _ = ask(bearer, {**QUESTION, "context": {"area": bowtie}})

    assert response.status_code == 400
    assert fake_agent.requests == []


def test_an_inside_out_viewport_is_400(bearer, fake_agent):
    response, _ = ask(bearer, {**QUESTION, "context": {"viewport": [36, 34, 35, 33]}})

    assert response.status_code == 400


def test_the_question_and_map_context_go_to_the_agent_as_this_user(bearer, user, fake_agent):
    fake_agent.answer = stream(sse(("done", {"text": "", "references": []})))
    context = {
        "viewport": [35.4, 33.7, 35.7, 34.0],
        "point": [35.5, 33.85],
        "area": AREA,
        "asset_id": ASSET,
    }

    response, _ = ask(bearer, {**QUESTION, "context": context})

    assert response.status_code == 200
    request = fake_agent.last
    assert str(request.url) == f"{AGENT_URL}/v1/users/{user.pk}/sessions/{SESSION}/turns"
    assert request.headers["Authorization"] == f"Bearer {TOKEN}"
    assert fake_agent.body() == {"prompt": QUESTION["prompt"], "context": context}


def test_a_blank_service_token_sends_no_authorization_header(bearer, fake_agent, settings):
    # "Bearer " alone is an illegal header value that httpx refuses to send.
    settings.AGENT_SERVICE_TOKEN = ""
    fake_agent.answer = stream(sse(("done", {"text": "", "references": []})))

    response, _ = ask(bearer, QUESTION)

    assert response.status_code == 200
    assert "Authorization" not in fake_agent.last.headers


def test_absent_context_fields_are_left_out(bearer, fake_agent):
    fake_agent.answer = stream(sse(("done", {"text": "", "references": []})))

    ask(bearer, QUESTION)

    assert fake_agent.body() == {"prompt": QUESTION["prompt"], "context": {}}


def test_a_clicked_feature_goes_to_the_agent_with_its_attributes(bearer, fake_agent):
    fake_agent.answer = stream(sse(("done", {"text": "", "references": []})))
    feature = {
        "asset_id": ASSET,
        "properties": {"name": "Hariri school", "floors": 3, "open": True, "note": None},
    }

    response, _ = ask(bearer, {**QUESTION, "context": {"feature": feature}})

    assert response.status_code == 200
    assert fake_agent.body()["context"] == {"feature": feature}


def test_a_clicked_feature_without_attributes_goes_with_none(bearer, fake_agent):
    fake_agent.answer = stream(sse(("done", {"text": "", "references": []})))

    ask(bearer, {**QUESTION, "context": {"feature": {"asset_id": ASSET}}})

    assert fake_agent.body()["context"] == {"feature": {"asset_id": ASSET, "properties": {}}}


@pytest.mark.parametrize(
    "feature",
    [
        {"properties": {"name": "x"}},  # no asset
        {"asset_id": "not-a-uuid", "properties": {}},
        {"asset_id": ASSET, "properties": {f"c{i}": "v" for i in range(41)}},
        {"asset_id": ASSET, "properties": {"name": "v" * 201}},
        {"asset_id": ASSET, "properties": {"k" * 101: "v"}},
        {"asset_id": ASSET, "properties": {"": "v"}},
        {"asset_id": ASSET, "properties": {"name": ["a", "list"]}},
        {"asset_id": ASSET, "properties": {"name": {"an": "object"}}},
    ],
)
def test_a_clicked_feature_over_its_caps_is_400(bearer, fake_agent, feature):
    response, _ = ask(bearer, {**QUESTION, "context": {"feature": feature}})

    assert response.status_code == 400
    assert fake_agent.requests == []


def test_the_answer_is_relayed_event_by_event(bearer, fake_agent):
    reference = {"kind": "passage", "asset_id": ASSET, "chunk_id": "c-12", "page": 3}
    fake_agent.answer = stream(
        sse(("step", {"tool": "doc_passages", "status": "started", "note": "Reading"})),
        sse(("text", {"delta": "It describes"}), ("text", {"delta": " security"})),
        sse(("reference", reference)),
        sse(("done", {"text": "It describes security", "references": [reference]})),
    )

    response, events = ask(bearer, QUESTION)

    assert response["Content-Type"] == "text/event-stream"
    assert response["X-Accel-Buffering"] == "no"
    assert events == [
        {"event": "step", "tool": "doc_passages", "status": "started", "note": "Reading"},
        {"event": "text", "delta": "It describes"},
        # The leading space survives: DRF would trim it by default.
        {"event": "text", "delta": " security"},
        {"event": "reference", "reference": reference},
        {"event": "done", "text": "It describes security", "references": [reference]},
    ]


def test_a_references_handle_name_and_data_type_are_relayed(bearer, fake_agent):
    reference = {
        "kind": "asset",
        "handle": "A1",
        "asset_id": ASSET,
        "name": "education_facilities",
        "data_type": "vector",
    }
    fake_agent.answer = stream(
        sse(("reference", reference)),
        sse(("done", {"text": "One layer [A1].", "references": [{**reference, "cited": True}]})),
    )

    _, events = ask(bearer, QUESTION)

    assert events == [
        {"event": "reference", "reference": reference},
        {"event": "done", "text": "One layer [A1].", "references": [{**reference, "cited": True}]},
    ]


def test_an_uncited_reference_keeps_its_false(bearer, fake_agent):
    # `cited: false` is a fact the panel acts on: it must not vanish like a null would.
    reference = {"kind": "asset", "handle": "A2", "asset_id": ASSET, "cited": False}
    fake_agent.answer = stream(sse(("done", {"text": "Nothing here.", "references": [reference]})))

    _, events = ask(bearer, QUESTION)

    assert events[0]["references"] == [reference]


def test_a_reference_without_a_handle_still_passes(bearer, fake_agent):
    reference = {"kind": "asset", "asset_id": ASSET}
    fake_agent.answer = stream(sse(("reference", reference)))

    _, events = ask(bearer, QUESTION)

    assert events[0] == {"event": "reference", "reference": reference}


def test_a_frame_with_a_place_handle_passes(bearer, fake_agent):
    """The agent names a found place `L1` and sends it on the frame (its docs/adr/010)."""
    reference = {
        "kind": "frame",
        "handle": "L1",
        "name": "Tripoli",
        "bbox": [35.8, 34.4, 35.9, 34.5],
    }
    fake_agent.answer = stream(
        sse(("reference", reference)),
        sse(("done", {"text": "", "references": [{**reference, "cited": False}]})),
    )

    _, events = ask(bearer, QUESTION)

    assert events == [
        {"event": "reference", "reference": reference},
        {"event": "done", "text": "", "references": [{**reference, "cited": False}]},
    ]


def test_a_handle_outside_the_pattern_ends_the_answer(bearer, fake_agent):
    fake_agent.answer = stream(
        sse(("reference", {"kind": "asset", "handle": "x1", "asset_id": ASSET})),
        sse(("done", {"text": "", "references": []})),
    )

    _, events = ask(bearer, QUESTION)

    assert events == [CUT_OFF]


def test_the_agents_error_event_ends_the_answer(bearer, fake_agent):
    fake_agent.answer = stream(
        sse(("text", {"delta": "It describes"})),
        sse(("error", {"message": "The model stopped.", "incomplete": True})),
        sse(("text", {"delta": " never sent"})),
    )

    _, events = ask(bearer, QUESTION)

    assert events[-1] == {"event": "error", "message": "The model stopped.", "incomplete": True}
    assert len(events) == 2


def test_a_stream_that_ends_without_done_is_marked_incomplete(bearer, fake_agent):
    fake_agent.answer = stream(sse(("text", {"delta": "It describes"})))

    _, events = ask(bearer, QUESTION)

    assert events == [
        {"event": "text", "delta": "It describes"},
        CUT_OFF,
    ]


def test_a_stream_that_breaks_is_marked_incomplete(bearer, fake_agent):
    fake_agent.answer = stream(
        sse(("text", {"delta": "It describes"})), then=httpx.ReadTimeout("silent")
    )

    _, events = ask(bearer, QUESTION)

    assert events[-1] == CUT_OFF


def test_an_event_outside_the_contract_ends_the_answer_and_is_not_relayed(bearer, fake_agent):
    fake_agent.answer = stream(
        sse(("text", {"delta": "See"})),
        sse(("reference", {"kind": "layer"})),  # no asset_id
        sse(("done", {"text": "See", "references": []})),
    )

    _, events = ask(bearer, QUESTION)

    assert events == [
        {"event": "text", "delta": "See"},
        CUT_OFF,
    ]


def test_an_event_kind_the_contract_lacks_is_skipped(bearer, fake_agent):
    fake_agent.answer = stream(
        sse(("thinking", {"delta": "hmm"})),
        sse(("done", {"text": "", "references": []})),
    )

    _, events = ask(bearer, QUESTION)

    assert [event["event"] for event in events] == ["done"]


def test_fields_the_contract_does_not_name_are_dropped(bearer, fake_agent):
    fake_agent.answer = stream(sse(("text", {"delta": "Hi", "tokens": 3})))

    _, events = ask(bearer, QUESTION)

    assert events[0] == {"event": "text", "delta": "Hi"}


def test_an_unreachable_agent_is_503_and_nothing_streams(bearer, fake_agent):
    fake_agent.answer = httpx.ConnectError("refused")

    response, events = ask(bearer, QUESTION)

    assert response.status_code == 503
    assert events is None


def test_an_agent_that_refuses_is_502(bearer, fake_agent):
    fake_agent.answer = httpx.Response(500, text="Traceback ...")

    response, _ = ask(bearer, QUESTION)

    assert response.status_code == 502
    assert response.json() == {"detail": "The Ask service returned an error"}


def test_an_agent_that_is_not_ready_is_503(bearer, fake_agent):
    fake_agent.answer = httpx.Response(503)

    response, _ = ask(bearer, QUESTION)

    assert response.status_code == 503
