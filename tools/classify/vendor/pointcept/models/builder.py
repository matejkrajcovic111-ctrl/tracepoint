"""Stub of Pointcept's registry: the decorators only return the class."""


class _Registry:
    def register_module(self, name=None, force=False, module=None):
        return (lambda cls: cls) if module is None else module


MODELS = _Registry()
MODULES = _Registry()
