from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ('clinic', '0007_booking_payment_confirmed_alter_booking_status'),
    ]
    operations = [
        migrations.AddField(
            model_name='patient',
            name='national_id',
            field=models.CharField(blank=True, max_length=40,
                                   verbose_name='رقم الهوية'),
        ),
        migrations.AddConstraint(
            model_name='patient',
            constraint=models.UniqueConstraint(
                condition=models.Q(national_id__gt=''),
                fields=('national_id',), name='patient_national_id_unique'),
        ),
    ]
