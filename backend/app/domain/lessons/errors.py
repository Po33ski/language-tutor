"""Why a lesson request was refused; the API maps each one to a status code."""


class LessonNotFoundError(Exception):
    """No such lesson, or it belongs to someone else (the two are not told apart)."""


class ProfileRequiredError(Exception):
    pass


class LessonEndedError(Exception):
    pass


class LessonBusyError(Exception):
    """The tutor is still answering in this lesson."""


class EmptyMessageError(Exception):
    pass


class LessonSummaryError(Exception):
    """The lesson could not be summarized; it stays active, so ending can be retried."""
