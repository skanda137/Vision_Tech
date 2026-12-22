"""Question bank and misconception taxonomy, written for Misconception Radar."""

from dataclasses import dataclass


@dataclass(frozen=True)
class Misconception:
    id: str
    name: str
    description: str
    sounds_like: str
    teaching_action: str


@dataclass(frozen=True)
class Question:
    id: str
    topic: str
    prompt: str
    correct_answer: str
    key_idea: str
    likely: tuple[str, ...]


MISCONCEPTIONS: tuple[Misconception, ...] = (
    Misconception(
        id="motion-needs-force",
        name="Motion needs a force",
        description="Believes a moving object needs a continuing force to keep moving, "
        "and slows down or stops when that force is removed.",
        sounds_like="it slows down because nothing is pushing it any more",
        teaching_action="Slide a puck on an air table, then on carpet. Ask what removed "
        "the speed on carpet. Name friction as the force that stops things, not the "
        "absence of a push.",
    ),
    Misconception(
        id="heavier-falls-faster",
        name="Heavier falls faster",
        description="Believes heavier objects fall faster than lighter ones when air "
        "resistance is negligible.",
        sounds_like="the heavier one lands first because it has more weight pulling it",
        teaching_action="Drop a book and a sheet of paper laid flat on top of it. Then "
        "show that twice the weight also means twice the mass to accelerate.",
    ),
    Misconception(
        id="pair-forces-cancel",
        name="Action and reaction cancel",
        description="Believes a Newton's third law pair cancels out, so nothing can "
        "accelerate.",
        sounds_like="the forces are equal and opposite so they cancel and it can't move",
        teaching_action="Draw two separate free-body diagrams, one per object. Ask on "
        "which object each force of the pair acts. Forces only cancel on the same object.",
    ),
    Misconception(
        id="zero-velocity-zero-force",
        name="No speed means no force",
        description="Believes that when an object is momentarily at rest, the force on "
        "it is zero.",
        sounds_like="at the top it stops, so there is no force on it",
        teaching_action="Ask what happens in the instant after the top. If the force were "
        "zero, the ball would hang there. Plot velocity against time through the top.",
    ),
    Misconception(
        id="no-gravity-in-space",
        name="No gravity in space",
        description="Believes gravity stops above the atmosphere, or needs air to act.",
        sounds_like="there is no gravity in space so they float",
        teaching_action="Ask what keeps the Moon in orbit. Then estimate gravity at the "
        "space station's height: still about nine tenths of the value on the ground.",
    ),
    Misconception(
        id="force-equals-velocity",
        name="Force sets speed",
        description="Believes the net force is proportional to velocity rather than to "
        "acceleration.",
        sounds_like="it moves at a steady speed because a steady force is acting on it",
        teaching_action="Compare a cart pushed with a steady force on a low-friction "
        "track with one coasting. Measure speed every second: steady force, rising speed.",
    ),
    Misconception(
        id="bigger-object-bigger-force",
        name="Bigger object pushes harder",
        description="Believes that in an interaction the larger, faster or more active "
        "object exerts the larger force.",
        sounds_like="the truck hits harder because it is heavier",
        teaching_action="Put two force sensors on colliding carts of very different mass. "
        "The readings match every time; the difference is in the accelerations.",
    ),
    Misconception(
        id="curved-path-memory",
        name="Curved motion continues",
        description="Believes an object released from a curved path keeps curving with "
        "no force acting.",
        sounds_like="it keeps curving because it was going round",
        teaching_action="Roll a marble out of a split ring on the floor and mark where it "
        "goes. Ask what force would be needed to keep it curving.",
    ),
)

QUESTIONS: tuple[Question, ...] = (
    Question(
        id="probe-engine-off",
        topic="Inertia",
        prompt="A space probe far from any star or planet is moving at 3 km/s. Its "
        "engine switches off. What happens to its speed? Explain why.",
        correct_answer="Its speed stays at 3 km/s.",
        key_idea="With no net force there is no acceleration, so the velocity stays "
        "constant. No force is needed to keep it moving.",
        likely=("motion-needs-force", "no-gravity-in-space", "force-equals-velocity"),
    ),
    Question(
        id="ball-at-top",
        topic="Forces in free fall",
        prompt="A ball is thrown straight up. At the very top of its path, what is the "
        "net force on it? Ignore air resistance. Explain.",
        correct_answer="Its weight, acting downwards. It is not zero.",
        key_idea="Gravity acts the whole time. Velocity is zero for an instant, but the "
        "acceleration is still g downwards.",
        likely=("zero-velocity-zero-force", "force-equals-velocity"),
    ),
    Question(
        id="vacuum-drop",
        topic="Free fall",
        prompt="A bowling ball and a tennis ball are dropped together from the same "
        "height inside a vacuum chamber. Which lands first? Explain.",
        correct_answer="They land at the same time.",
        key_idea="The larger weight is matched by the larger mass, so both accelerate "
        "at g.",
        likely=("heavier-falls-faster",),
    ),
    Question(
        id="truck-car",
        topic="Newton's third law",
        prompt="A loaded truck hits a small car head-on. During the collision, which "
        "vehicle exerts the larger force on the other? Explain.",
        correct_answer="Neither: the forces are equal in size and opposite in direction.",
        key_idea="The forces form a third-law pair. The car is damaged more because its "
        "smaller mass gives it a larger acceleration.",
        likely=("bigger-object-bigger-force",),
    ),
    Question(
        id="horse-cart",
        topic="Newton's third law",
        prompt="A horse pulls a cart. The cart pulls back on the horse with an equal and "
        "opposite force. How can the horse and cart speed up? Explain.",
        correct_answer="The pair acts on different objects, so it does not cancel. They "
        "speed up because the ground pushes the horse forward harder than the "
        "backward forces on them.",
        key_idea="Only forces acting on the same object add up. Look at the forces on "
        "the horse and cart system, including the ground's push.",
        likely=("pair-forces-cancel",),
    ),
    Question(
        id="space-station",
        topic="Gravity",
        prompt="Astronauts on the International Space Station float inside it. Is there "
        "gravity acting on them? Explain.",
        correct_answer="Yes. Gravity there is about 90% of its value on the ground.",
        key_idea="They float because they and the station are falling together around "
        "the Earth, not because gravity is missing.",
        likely=("no-gravity-in-space",),
    ),
    Question(
        id="puck-on-ice",
        topic="Inertia",
        prompt="A hockey puck slides across frictionless ice at a constant velocity. "
        "What is the net force on it? Explain.",
        correct_answer="Zero.",
        key_idea="Constant velocity means zero acceleration, so the net force is zero.",
        likely=("force-equals-velocity", "motion-needs-force"),
    ),
    Question(
        id="curved-tube",
        topic="Inertia",
        prompt="A marble rolls through a curved tube lying flat on a table and comes "
        "out of the end. Describe its path after it leaves the tube. Explain.",
        correct_answer="A straight line, along the direction it was moving as it left.",
        key_idea="Once the tube stops pushing it sideways there is no force to curve "
        "its path.",
        likely=("curved-path-memory",),
    ),
)

MISCONCEPTION_IDS = frozenset(m.id for m in MISCONCEPTIONS)
QUESTIONS_BY_ID = {q.id: q for q in QUESTIONS}
