"""Why an account request was refused; the API maps each one to a status code."""


class EmailTakenError(Exception):
    pass


class ProfileTakenError(Exception):
    pass


class WrongPasswordError(Exception):
    """The current password given to confirm a change is incorrect."""


class ConfirmationMismatchError(Exception):
    """The account to delete, named by its email, is not the one that is signed in."""


class PasswordPolicyError(ValueError):
    """The password is not allowed; the message can be shown to the user."""
