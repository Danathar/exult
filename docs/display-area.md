# UI_display_area: where this fork differs

The arguments of `UI_display_area` are described in
[the intrinsics reference](exult_intrinsics.md#display_area), which comes from
upstream. This fork also ends a view left up with flag `2` in the cases below.

A view of another map left up with flag `2` also ends when the Avatar walks or
is moved (stop the Avatar first), when a moving barge steps, when the party
teleports, and when the game saves on its own.
