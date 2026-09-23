import re


def _md_to_plaintext(markdown: str) -> str:
    text = re.sub(r"#{1,6}\s+", "", markdown)
    text = re.sub(r"\*\*(.+?)\*\*", r"\1", text)
    text = re.sub(r"\*(.+?)\*", r"\1", text)
    text = re.sub(r"(.+?)", r"\1", text)
    text = re.sub(r"`.*?`", "", text, flags=re.DOTALL)
    text = re.sub(r"\[(.+?)\]\(.+?\)", r"\1", text)
    text = re.sub(r"^\s*[-*+]\s+", "- ", text, flags=re.MULTILINE)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _split_into_sections(markdown: str) -> list:
    sections = []
    current_heading = "Overview"
    current_body: list[str] = []
    for line in markdown.splitlines():
        if re.match(r"^#{1,3}\s+", line):
            if current_body:
                sections.append(
                    {"heading": current_heading, "body": "\n".join(current_body).strip()}
                )
                current_body = []
            current_heading = re.sub(r"^#{1,3}\s+", "", line).strip()
        else:
            current_body.append(line)
    if current_body:
        sections.append({"heading": current_heading, "body": "\n".join(current_body).strip()})
    return sections or [{"heading": "Response", "body": _md_to_plaintext(markdown)}]
