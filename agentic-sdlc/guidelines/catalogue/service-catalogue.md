# Service catalogue

- Compare what the request needs with what each service is for and which data it owns, not with words that happen to match.
- Prefer to extend a service that already owns the data or the business rule. Two services must not own the same data.
- Recommend a new service only for a separate responsibility, or when it has to be released, scaled or secured on its own. Name that reason.
- Say when a service comes close and why it is still not the place. Say when another open iteration is building something similar.
- A recommendation is not a decision: a person confirms it or gives a reason for another choice.
- Before there are requirements, say that you are unsure rather than guess. Ask about the data and the rules, never about services.
- One iteration changes one service. Name work on another service as separate work.
